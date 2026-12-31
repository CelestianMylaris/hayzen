import type { Course } from "@hayzen/contracts";
import { Check, ExternalLink, ListChecks, X } from "lucide-react";
import { Progress, Section } from "~/components/section";
import { Badge } from "~/components/ui/badge";
import { openExternal } from "~/lib/external";
import { relativeTime } from "~/lib/format";

/** Points towards passing and tutorial attendance, as the course's submission site reports them. */
export function CourseworkSection({
  coursework: c,
  now,
}: {
  readonly coursework: NonNullable<Course["coursework"]>;
  readonly now: Date;
}) {
  const missing = Math.round((c.passPoints - c.points) * 100) / 100;
  const attended = c.tutorials.filter((t) => t.attended).length;
  return (
    <Section
      title="Points and attendance"
      icon={<ListChecks size={13} />}
      className="!mb-0"
      aside={
        <button
          type="button"
          className="inline-flex cursor-pointer items-center gap-1 hover:text-fg pointer-coarse:-my-3 pointer-coarse:min-h-11"
          onClick={() => openExternal(c.url)}
        >
          Open <ExternalLink size={11} aria-hidden />
        </button>
      }
    >
      <div className="card space-y-3 px-4 py-3 text-[0.8125rem]">
        <div>
          <div className="nums flex items-baseline justify-between gap-2">
            <span className="font-semibold">
              {c.points} of {c.passPoints} points to pass
            </span>
            <span className="text-xs text-fg-subtle">{c.courseMax} in total</span>
          </div>
          <Progress
            value={c.passPoints > 0 ? c.points / c.passPoints : 1}
            tone={missing <= 0 ? "ok" : "accent"}
            className="my-1.5"
          />
          <p className="nums text-xs text-fg-muted">
            {missing <= 0 ? "Enough points to pass" : `${missing} more needed`}
            {c.pendingSheets > 0 &&
              ` · ${c.pendingSheets} ${c.pendingSheets === 1 ? "sheet" : "sheets"} still being graded`}
          </p>
          <p className="nums text-xs text-fg-subtle">
            Sheets {c.sheetPoints} · Tutorials {c.tutorialPoints}
          </p>
        </div>
        <div>
          <p className="nums font-semibold">
            {attended} of {c.tutorials.length} tutorials attended
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1">
            {c.tutorials.map((t) => (
              <li key={t.sheet}>
                <Badge
                  variant={t.attended ? "success" : "secondary"}
                  title={`Tutorial for sheet ${t.sheet}: ${t.attended ? "attended" : "no attendance recorded"}`}
                >
                  {t.attended ? <Check className="size-3" /> : <X className="size-3" />}
                  <span className="sr-only">
                    {t.attended ? "Attended" : "Not recorded"}, sheet{" "}
                  </span>
                  {t.sheet}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
        <p className="nums">
          Presented {c.presentations}
          {c.requiredPresentations ? ` of ${c.requiredPresentations} required` : ""}{" "}
          {c.presentations === 1 && !c.requiredPresentations ? "time" : "times"}
        </p>
        <p className="text-xs text-fg-subtle">Updated {relativeTime(c.observedAt, now)}</p>
      </div>
    </Section>
  );
}
