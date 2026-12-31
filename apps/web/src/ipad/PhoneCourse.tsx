import type { Assessment, Course, CourseMaterial, SemesterView } from "@hayzen/contracts";
import { classifyUrgency, dueSortKeyMs, isPastWork } from "@hayzen/core";
import { ChevronLeft, ChevronRight, ExternalLink, FileText, Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CourseworkSection } from "~/components/CourseworkSection";
import { openExternal, safeHttpUrl } from "~/lib/external";
import {
  availabilityLabel,
  clockLabel,
  COURSE_COLOR,
  cx,
  dueLabel,
  formatDay,
  pct,
  submittedLabel,
  TONE_CLASS,
  urgencyLabel,
  type UrgencyTone,
} from "~/lib/format";
import { examLabel } from "~/lib/schedule";
import { PdfPage, pageAspect, usePdfPage } from "~/pdf/PdfPage";
import { usePdfDocument } from "~/pdf/usePdfDocument";
import { errorMessage, type LiveRpcClient } from "~/rpc/client";
import { needsDownload } from "./Library";
import { PageStack } from "./PageStack";

const LINK_TYPE = "application/vnd.hayzen.link";

/** Lets the phone's own back button or back swipe close `depth` open screens, one at a time. */
export function useBackStack(depth: number, onBack: (depth: number) => void) {
  const back = useRef(onBack);
  back.current = onBack;
  const pushed = useRef(0);
  useEffect(() => {
    while (pushed.current < depth) history.pushState({ hzDepth: ++pushed.current }, "");
  }, [depth]);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const at: unknown = e.state?.hzDepth;
      pushed.current = typeof at === "number" ? at : 0;
      back.current(pushed.current);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
}

/** What one piece of work says about itself: its result, or how soon it is due. */
export function workStatus(
  a: Assessment,
  now: Date,
  tz: string,
): { readonly word: string; readonly tone: UrgencyTone | "ok" } {
  if (a.score !== null || a.state === "graded")
    return { word: a.displayedGrade ?? (a.score !== null ? pct(a.score) : "Graded"), tone: "ok" };
  if (a.state === "submitted") return { word: "Submitted", tone: "ok" };
  if (a.state === "excused") return { word: "Excused", tone: "quiet" };
  if (a.state === "missing") return { word: "Missing", tone: "brick" };
  const { status, daysUntil } = classifyUrgency(a, now, tz);
  return urgencyLabel(status, daysUntil);
}

export function isOpenWork(a: Assessment, now: Date, tz: string): boolean {
  return (
    a.score === null &&
    (a.state === "upcoming" || a.state === "missing") &&
    !isPastWork(classifyUrgency(a, now, tz).status)
  );
}

export function WorkRow({
  assessment: a,
  course,
  now,
  tz,
}: {
  readonly assessment: Assessment;
  /** Shown when the list mixes courses. */
  readonly course?: Course | undefined;
  readonly now: Date;
  readonly tz: string;
}) {
  const { word, tone } = workStatus(a, now, tz);
  const open = isOpenWork(a, now, tz);
  const detail = [
    a.due && dueLabel(a.due, now, tz),
    open ? availabilityLabel(a, now, tz)?.label : submittedLabel(a, tz),
  ].filter(Boolean);
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm">
          {course && (
            <span
              className={cx(
                "font-mono text-[0.8rem] font-semibold",
                COURSE_COLOR[course.color].text,
              )}
            >
              {course.code}{" "}
            </span>
          )}
          {a.title}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
          {detail.join(" · ") || "No date yet"}
        </span>
        {a.feedback && (
          <span className="mt-1 block text-xs whitespace-pre-line text-muted-foreground">
            {a.feedback}
          </span>
        )}
      </span>
      <span
        className={cx(
          "chip flex-none tabular-nums",
          tone === "ok" ? "bg-ok-soft text-ok" : TONE_CLASS[tone],
        )}
      >
        {word}
      </span>
    </>
  );
  const row = "flex w-full items-center gap-3 py-2.5 text-left";
  return (
    <li>
      {safeHttpUrl(a.url) ? (
        <button
          type="button"
          onClick={() => openExternal(a.url)}
          className={cx(row, "cursor-pointer")}
        >
          {body}
          <ExternalLink
            aria-label="Opens in the browser"
            className="size-3.5 flex-none text-muted-foreground"
          />
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

/** Open work of every course, soonest first. */
export function comingUp(
  semester: SemesterView,
  now: Date,
  tz: string,
): ReadonlyArray<{ readonly assessment: Assessment; readonly course: Course | undefined }> {
  const courses = new Map(semester.courses.map((c) => [c.id, c]));
  return semester.assessments
    .filter((a) => a.due && isOpenWork(a, now, tz))
    .sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due))
    .map((assessment) => ({ assessment, course: courses.get(assessment.courseId) }));
}

export function CourseScreen({
  course,
  semester,
  now,
  tz,
  files,
}: {
  readonly course: Course;
  readonly semester: SemesterView;
  readonly now: Date;
  readonly tz: string;
  readonly files: ReactNode;
}) {
  const { open, done, exams } = useMemo(() => {
    const items = semester.assessments
      .filter((a) => a.courseId === course.id)
      .sort((a, b) => dueSortKeyMs(a.due) - dueSortKeyMs(b.due));
    return {
      open: items.filter((a) => isOpenWork(a, now, tz)),
      // The newest result first.
      done: items.filter((a) => !isOpenWork(a, now, tz)).reverse(),
      exams: semester.exams.filter((e) => e.courseId === course.id),
    };
  }, [semester, course.id, now, tz]);
  return (
    <>
      <header className="pt-1 pb-5">
        <p className={cx("font-mono text-sm font-semibold", COURSE_COLOR[course.color].text)}>
          {course.code}
        </p>
        <h1 className="mt-0.5 font-display text-[1.45rem] leading-tight font-bold">
          {course.name}
        </h1>
        {safeHttpUrl(course.lmsUrl) && (
          <button
            type="button"
            onClick={() => openExternal(course.lmsUrl)}
            className="mt-2 inline-flex cursor-pointer items-center gap-1 text-xs text-muted-foreground"
          >
            Open course page <ExternalLink className="size-3" aria-hidden />
          </button>
        )}
      </header>
      {course.coursework && (
        <div className="mb-6">
          <CourseworkSection coursework={course.coursework} now={now} />
        </div>
      )}
      {exams.length > 0 && (
        <Group title="Exams">
          {exams.map((e) => (
            <li key={e.id} className="py-2.5 text-sm">
              {examLabel(e)}
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {[
                  formatDay(e.date, { weekday: "short", month: "short", day: "numeric" }),
                  clockLabel(e.startTime),
                  e.location,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </Group>
      )}
      <Group title="Coming up" empty="Nothing due.">
        {open.map((a) => (
          <WorkRow key={a.id} assessment={a} now={now} tz={tz} />
        ))}
      </Group>
      {done.length > 0 && (
        <Group title="Done and past">
          {done.map((a) => (
            <WorkRow key={a.id} assessment={a} now={now} tz={tz} />
          ))}
        </Group>
      )}
      {files}
    </>
  );
}

function Group({
  title,
  empty,
  children,
}: {
  readonly title: string;
  readonly empty?: string;
  readonly children: ReactNode;
}) {
  const none = Array.isArray(children) && children.length === 0;
  return (
    <section className="mb-6">
      <h2 className="mb-1 text-xs font-medium text-muted-foreground">{title}</h2>
      {none ? (
        <p className="py-2 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border/70">{children}</ul>
      )}
    </section>
  );
}

/** Files grouped by their folder, in the order the course lists them. */
export function byFolder(
  materials: ReadonlyArray<CourseMaterial>,
): ReadonlyArray<readonly [string, ReadonlyArray<CourseMaterial>]> {
  const folders = new Map<string, CourseMaterial[]>();
  for (const m of materials) {
    if (m.sourceKind === "notebook") continue;
    const key = m.modulePath ?? "";
    folders.set(key, [...(folders.get(key) ?? []), m]);
  }
  const compare = new Intl.Collator("de", { numeric: true }).compare;
  return [...folders]
    .sort(([a], [b]) => compare(a, b))
    .map(([name, list]) => [name, list.sort((a, b) => compare(a.title, b.title))] as const);
}

export function CourseFiles({
  courseId,
  transport,
  online,
  onOpen,
}: {
  readonly courseId: Course["id"];
  readonly transport: LiveRpcClient;
  readonly online: boolean;
  readonly onOpen: (m: CourseMaterial) => void;
}) {
  const [materials, setMaterials] = useState<ReadonlyArray<CourseMaterial>>();
  const [opening, setOpening] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!online) return;
    let alive = true;
    const load = () =>
      void transport.call("materials.list", { courseId }).then(
        (list) => {
          if (!alive) return;
          setMaterials(list);
          setError(undefined);
        },
        (err: unknown) => alive && setError(errorMessage(err)),
      );
    load();
    const off = transport.subscribe("semester.subscribe", {}, load);
    return () => {
      alive = false;
      off();
    };
  }, [courseId, online, transport]);
  const folders = useMemo(() => byFolder(materials ?? []), [materials]);

  const open = async (m: CourseMaterial) => {
    if (m.mimeType === LINK_TYPE) return openExternal(m.remoteUrl);
    setError(undefined);
    setOpening(m.id);
    try {
      onOpen(needsDownload(m) ? await transport.call("materials.download", { id: m.id }) : m);
    } catch (err) {
      setError(`${m.title}: ${errorMessage(err)}`);
    } finally {
      setOpening(undefined);
    }
  };

  return (
    <section className="mb-6">
      <h2 className="mb-1 text-xs font-medium text-muted-foreground">Files</h2>
      {error && (
        <p role="alert" className="py-2 text-sm text-destructive-foreground">
          {error}
        </p>
      )}
      {!online ? (
        <p className="py-2 text-sm text-muted-foreground">
          Files open while your computer is connected.
        </p>
      ) : !materials ? (
        !error && <p className="py-2 text-sm text-muted-foreground">Loading…</p>
      ) : folders.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">No files yet.</p>
      ) : (
        folders.map(([name, list]) => (
          <details
            key={name}
            className="group border-b border-border/70"
            open={folders.length === 1}
          >
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 text-sm [&::-webkit-details-marker]:hidden">
              <ChevronRight
                className="size-4 flex-none text-muted-foreground transition-transform group-open:rotate-90"
                aria-hidden
              />
              <span className="min-w-0 flex-1">{name || "Course files"}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{list.length}</span>
            </summary>
            <ul className="pb-2 pl-6">
              {list.map((m) => (
                <li key={m.id}>
                  <button
                    type="button"
                    disabled={opening !== undefined}
                    onClick={() => void open(m)}
                    className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 py-2 text-left text-sm disabled:opacity-60"
                  >
                    {opening === m.id ? (
                      <Loader2 className="size-4 flex-none animate-spin" aria-label="Opening" />
                    ) : m.mimeType === LINK_TYPE ? (
                      <ExternalLink
                        className="size-4 flex-none text-muted-foreground"
                        aria-label="Opens in the browser"
                      />
                    ) : (
                      <FileText className="size-4 flex-none text-muted-foreground" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 break-words">{m.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        ))
      )}
    </section>
  );
}

export function BackButton({
  label,
  onClick,
}: {
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="-ml-1.5 inline-flex min-h-11 cursor-pointer items-center gap-0.5 text-sm text-muted-foreground"
    >
      <ChevronLeft className="size-5" aria-hidden /> {label}
    </button>
  );
}

/** One file, to read. Writing on it stays on the tablet and the computer. */
export function FileScreen({
  material: m,
  transport,
}: {
  readonly material: CourseMaterial;
  readonly transport: LiveRpcClient;
}) {
  const url = m.sha256 ? transport.fileUrl(m.sha256) : null;
  if (url && m.mimeType === "application/pdf") return <PdfScreen url={url} />;
  if (url && m.mimeType.startsWith("image/"))
    return (
      <div className="min-h-0 flex-1 overflow-auto">
        <img src={url} alt={m.title} className="w-full" />
      </div>
    );
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-sm text-muted-foreground">
      <p>Hayzen can’t show this kind of file on a phone.</p>
      {safeHttpUrl(m.remoteUrl) && (
        <button
          type="button"
          onClick={() => openExternal(m.remoteUrl)}
          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 font-medium text-foreground"
        >
          Open in the browser <ExternalLink className="size-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}

function PdfScreen({ url }: { readonly url: string }) {
  const pdf = usePdfDocument(url);
  const first = usePdfPage(pdf.doc, 1);
  const [aspects, setAspects] = useState<ReadonlyMap<number, number>>(new Map());
  const onAspect = useCallback((n: number, a: number) => {
    setAspects((prev) => (prev.get(n) === a ? prev : new Map(prev).set(n, a)));
  }, []);
  if (pdf.status === "error")
    return <p className="p-8 text-center text-sm text-destructive-foreground">{pdf.message}</p>;
  if (!pdf.doc || !first) return <p className="p-8 text-center text-sm">Opening…</p>;
  const { doc } = pdf;
  return (
    <PageStack
      count={doc.numPages}
      aspectOf={(n) => aspects.get(n) ?? pageAspect(first)}
      penDown={false}
      renderPage={(n, width, near) =>
        near ? (
          <ReadPage doc={doc} n={n} width={width} onAspect={onAspect} />
        ) : (
          <div className="hz-paper size-full" />
        )
      }
    />
  );
}

function ReadPage({
  doc,
  n,
  width,
  onAspect,
}: {
  readonly doc: Parameters<typeof usePdfPage>[0];
  readonly n: number;
  readonly width: number;
  readonly onAspect: (n: number, aspect: number) => void;
}) {
  const page = usePdfPage(doc, n);
  useEffect(() => {
    if (page) onAspect(n, pageAspect(page));
  }, [page, n, onAspect]);
  return <PdfPage page={page} width={width} />;
}
