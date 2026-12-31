import type { Course, CourseId, UniversityId } from "@hayzen/contracts";
import { stripHtml, validateIsoDate } from "./html-text.js";
import { addCalendarDays, getLocalParts, localDateTimeToUtcMs } from "./time.js";
import type { IliasDriverConfig } from "./universities.js";

/** ILIAS has no student API, so this reads the pages a signed-in student sees (checked against ILIAS 10.15). */

const COLORS: ReadonlyArray<Course["color"]> = ["moss", "plum", "denim", "ochre", "rose"];
const HOUR_MS = 3_600_000;
/** Resits and grade reviews run after the semester ends. */
const PAST_TERM_GRACE_MS = 30 * 24 * HOUR_MS;

/** "My Courses and Groups". ILIAS answers it with HTTP 200 and no list when signed out. */
export const iliasMembershipsPath = "/ilias.php?baseClass=ilmembershipoverviewgui";

/** Every assignment of an exercise, finished ones included. */
export const iliasExercisePath = (refId: string) =>
  `/ilias.php?baseClass=ilexercisehandlergui&cmdClass=ilObjExerciseGUI&cmd=showOverview&ref_id=${refId}&mode=all`;

export type IliasContainerType = "crs" | "grp" | "fold" | "wiki";
export const iliasContainerPath = (type: IliasContainerType, refId: string) =>
  `/goto.php/${type}/${refId}`;

type LinkParams = Readonly<Record<string, RegExp>>;
const ID = /^\d{1,12}$/;
const CMD_NODE = /^[a-z0-9:]{1,60}$/i;

const PAGE_FILE_PARAMS: LinkParams = {
  baseClass: /^[a-z]{1,40}$/i,
  cmdNode: CMD_NODE,
  cmdClass: /^[a-z]{1,40}$/i,
  cmd: /^downloadFile$/,
  ref_id: ID,
  page: /^[^\p{Cc}]{1,200}$/u,
  wpg_id: ID,
  file_id: /^il__file_\d{1,12}$/,
};
/** One assignment's page. It has no `cmd`, so it can only be shown. */
const ASSIGNMENT_PARAMS: LinkParams = {
  baseClass: /^ilexercisehandlergui$/i,
  cmdNode: CMD_NODE,
  cmdClass: /^ilAssignmentPresentationGUI$/i,
  ref_id: ID,
  ass_id: ID,
  mode: /^all$/,
  from_overview: /^1$/,
};
/** A file the tutor returned to the student. */
const FEEDBACK_FILE_PARAMS: LinkParams = {
  baseClass: /^ilexercisehandlergui$/i,
  cmdNode: CMD_NODE,
  cmdClass: /^ilexsubmissiongui$/i,
  cmd: /^downloadFeedbackFile$/,
  ref_id: ID,
  ass_id: ID,
  mode: /^all$/,
  file: /^[^\p{Cc}\\/]{1,300}$/u,
};

/** Whether a link holds only known parameters, each once, and all the required ones. */
function hasOnlyParams(path: string, allowed: LinkParams, required: readonly string[]): boolean {
  if (!path.startsWith("/ilias.php?") || path.includes("#")) return false;
  const params = [...new URLSearchParams(path.slice("/ilias.php?".length))];
  const names = new Set(params.map(([name]) => name));
  return (
    names.size === params.length &&
    required.every((name) => names.has(name)) &&
    params.every(([name, value]) =>
      Boolean(Object.hasOwn(allowed, name) && allowed[name]!.test(value)),
    )
  );
}

/** Transport allowlist for pages. ILIAS also leaves courses through plain GET links, so nothing else may pass. */
export function isIliasPagePath(path: string): boolean {
  return (
    path === iliasMembershipsPath ||
    path === iliasExercisePath(/&ref_id=(\d{1,12})&/.exec(path)?.[1] ?? "") ||
    /^\/goto\.php\/(?:crs|grp|fold|wiki)\/\d{1,12}$/.test(path) ||
    hasOnlyParams(path, ASSIGNMENT_PARAMS, ["baseClass", "cmdClass", "ref_id", "ass_id"])
  );
}

/** Transport allowlist for downloads: a repository file, one attached to a page's text, or a returned correction. */
export function isIliasFilePath(path: string): boolean {
  return (
    /^\/goto\.php\/file\/\d{1,12}\/download$/.test(path) ||
    hasOnlyParams(path, PAGE_FILE_PARAMS, ["cmd", "file_id"]) ||
    hasOnlyParams(path, FEEDBACK_FILE_PARAMS, [
      "baseClass",
      "cmdClass",
      "cmd",
      "ref_id",
      "ass_id",
      "file",
    ])
  );
}

/** Only a signed-in page offers to sign out. */
export const isIliasSignedIn = (html: string): boolean => /[?&;]cmd=doLogout\b/.test(html);

const attr = (tag: string, name: string): string =>
  new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, "i").exec(tag)?.[1]?.replace(/&amp;/g, "&") ?? "";

/** A same-origin path from an ILIAS link, which may be absolute or relative to the site root. */
function pathOf(href: string, origin: string): string | null {
  try {
    const url = new URL(href, `${origin}/`);
    return url.origin === origin ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}

function permalink(path: string): { type: string; refId: string } | null {
  const m = /^\/goto\.php\/([a-z]{2,8})\/(\d{1,12})$/.exec(path);
  return m && { type: m[1]!, refId: m[2]! };
}

// ── Courses ──────────────────────────────────────────────────────────────────

export interface IliasTerm {
  readonly label: string;
  readonly endMs: number;
}

/** German semesters: WiSe runs October to March, SoSe April to September. */
export function parseGermanSemester(text: string, tz: string): IliasTerm | null {
  const winter =
    /(?<![\p{L}\p{N}])(?:WiSe|WS|Wintersemester)\s*(?:20)?(\d{2})\s*[/-]\s*(?:20)?(\d{2})(?!\d)/iu.exec(
      text,
    );
  if (winter && (Number(winter[1]) + 1) % 100 === Number(winter[2])) {
    const end = 2000 + Number(winter[2]);
    return {
      label: `WiSe 20${winter[1]}/${winter[2]}`,
      endMs: localDateTimeToUtcMs(`${end}-04-01`, 0, 0, 0, tz),
    };
  }
  const summer =
    /(?<![\p{L}\p{N}])(?:SoSe|SS|Sommersemester)\s*(?:20)?(\d{2})(?!\d|\s*[/-]\s*\d)/iu.exec(text);
  return (
    summer && {
      label: `SoSe 20${summer[1]}`,
      endMs: localDateTimeToUtcMs(`20${summer[1]}-10-01`, 0, 0, 0, tz),
    }
  );
}

const TERM_TEXT =
  /[\s|(,–-]*(?<![\p{L}\p{N}])(?:WiSe|WS|Wintersemester|SoSe|SS|Sommersemester)\s*\d{2,4}(?:\s*[/-]\s*\d{2,4})?\)?/giu;
/** Freiburg course numbers: "11LE50V-BScMST-4000". */
const COURSE_NUMBER = /(?<![\p{L}\p{N}])\d{2}LE\d{2}\p{L}{0,4}(?:-[\p{L}\p{N}]+)+/gu;
const TRAILING_KIND =
  /[\s,:|–-]+(?:Vorlesung|Übung|Vorlesung und Übung|Seminar|Praktikum|Tutorat|deutsch|englisch)\s*$/iu;

/** Whether a semester is over, with time left for resits. Text that names no semester is not. */
export function isPastGermanSemester(text: string, tz: string, now: Date): boolean {
  const term = parseGermanSemester(text, tz);
  return term !== null && now.getTime() > term.endMs + PAST_TERM_GRACE_MS;
}

/** The title without course number, semester and format, plus the short form Hayzen shows as the code. */
export function iliasCourseNames(title: string): { code: string; name: string } {
  const trim = (s: string) => s.replace(/^[\s,;:|–-]+|[\s,;:|–-]+$/g, "").replace(/\s+/g, " ");
  let name = trim(title.replace(COURSE_NUMBER, " ").replace(TERM_TEXT, " "));
  for (let next = trim(name.replace(TRAILING_KIND, "")); next && next !== name;) {
    name = next;
    next = trim(name.replace(TRAILING_KIND, ""));
  }
  name = (name || title).slice(0, 180);
  const short = trim(name.split(/\s(?:für|for)\s|[:,(|]|\s[–-]\s/iu)[0]!);
  return { code: (short || name).slice(0, 40), name };
}

export interface IliasCourse {
  readonly course: Course;
  /** The course itself, then the groups the student belongs to inside it. */
  readonly roots: ReadonlyArray<{ type: "crs" | "grp"; refId: string; title: string }>;
}

type IliasContext = IliasDriverConfig & { readonly universityId: UniversityId };

/**
 * Current courses from the membership page. ILIAS lists each entry under its parent, so a tutorial group sits under
 * its course's title and joins that course. A group of a finished course goes with it. Courses that name no semester
 * stay, since some are reused every year.
 */
export function parseIliasMemberships(
  html: string,
  context: IliasContext,
  now: Date,
): IliasCourse[] {
  const start = html.indexOf('id="block_dash_mem_');
  if (start < 0) throw new Error("ILIAS did not show the course list. Previous data was kept.");
  const end = html.indexOf("<dialog", start);
  const entries: Array<{ type: "crs" | "grp"; refId: string; title: string; parent: string }> = [];
  let parent = "";
  for (const m of html
    .slice(start, end < 0 ? undefined : end)
    .matchAll(/<h3\b[^>]*>([^]*?)<\/h3>|<h4\b[^>]*il-item-title[^>]*>([^]*?)<\/h4>/g)) {
    if (m[1] !== undefined) {
      parent = stripHtml(m[1]);
      continue;
    }
    const path = pathOf(attr(/<a\b[^>]*>/.exec(m[2]!)?.[0] ?? "", "href"), context.origin);
    const link = path && permalink(path);
    const title = stripHtml(m[2]!);
    if (link && title && (link.type === "crs" || link.type === "grp"))
      entries.push({ type: link.type, refId: link.refId, title, parent });
  }
  const courseTitles = new Set(entries.filter((e) => e.type === "crs").map((e) => e.title));
  const isNested = (e: (typeof entries)[number]) => e.type === "grp" && courseTitles.has(e.parent);
  return entries.flatMap((entry): IliasCourse[] => {
    if (isNested(entry)) return [];
    const term = parseGermanSemester(entry.title, context.timeZone);
    if (isPastGermanSemester(entry.title, context.timeZone, now)) return [];
    const nested = entries.filter(
      (e) => entry.type === "crs" && isNested(e) && e.parent === entry.title,
    );
    return [
      {
        course: {
          id: `course_ilias_${context.universityId}_${entry.refId}` as CourseId,
          universityId: context.universityId,
          ...iliasCourseNames(entry.title),
          color: COLORS[Number(entry.refId.slice(-4)) % COLORS.length]!,
          term: term?.label ?? "Current Semester",
          lmsUrl: context.origin + iliasContainerPath(entry.type, entry.refId),
        },
        roots: [entry, ...nested].map(({ type, refId, title }) => ({ type, refId, title })),
      },
    ];
  });
}

// ── Course content ───────────────────────────────────────────────────────────

const MONTHS = ["jan", "feb", "mär", "apr", "mai", "jun", "jul", "aug", "sep", "okt", "nov", "dez"];
const ENGLISH_MONTHS: Readonly<Record<string, number>> = { mar: 3, may: 5, oct: 10, dec: 12 };

/** "21. Dez. 2026, 15:37", "Heute, 15:37" for recent files, or "Morgen, 15:10" for deadlines. */
export function parseIliasDate(text: string, now: Date, tz: string): string | undefined {
  const time = /,\s*(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!time || Number(time[1]) > 23 || Number(time[2]) > 59) return undefined;
  const relative = /^\s*(heute|today|gestern|yesterday|morgen|tomorrow)\b/i
    .exec(text)?.[1]
    ?.toLowerCase();
  let date;
  if (relative) {
    const today = getLocalParts(now, tz).date;
    const offset = /^(?:gestern|yesterday)$/.test(relative)
      ? -1
      : /^(?:morgen|tomorrow)$/.test(relative)
        ? 1
        : 0;
    date = addCalendarDays(today, offset);
  } else {
    const day = /^\s*(\d{1,2})\.\s*(\p{L}{3})\p{L}*\.?\s+(20\d{2})/u.exec(text);
    if (!day) return undefined;
    const key = day[2]!.toLowerCase();
    const month = ENGLISH_MONTHS[key] ?? MONTHS.indexOf(key) + 1;
    date = validateIsoDate(day[3]!, String(month).padStart(2, "0"), day[1]!.padStart(2, "0"));
  }
  return date
    ? new Date(localDateTimeToUtcMs(date, Number(time[1]), Number(time[2]), 0, tz)).toISOString()
    : undefined;
}

export interface IliasFile {
  readonly key: string;
  readonly title: string;
  readonly fileName: string;
  readonly path: string;
  readonly modifiedAt?: string;
  /** Rounded, as ILIAS shows it. */
  readonly sizeMb?: number;
}

export interface IliasPage {
  readonly files: IliasFile[];
  readonly containers: Array<{ type: IliasContainerType; refId: string; title: string }>;
  readonly exercises: Array<{ refId: string; title: string }>;
}

/** Files, subfolders and exercises on a course, group, folder or wiki page. Other entries (forums, surveys) are left out. */
export function parseIliasPage(html: string, context: IliasDriverConfig, now: Date): IliasPage {
  const files: IliasFile[] = [];
  const containers: IliasPage["containers"] = [];
  const exercises: IliasPage["exercises"] = [];

  for (const chunk of html.split(/<li\b(?=[^>]*\bid="item_row_)/).slice(1)) {
    const heading = /<h3\b[^>]*il_ContainerItemTitle[^>]*>([^]*?)<\/h3>/.exec(chunk);
    const link = heading && /<a\b[^>]*>([^]*?)<\/a>/.exec(heading[1]!);
    if (!link) continue;
    const path = pathOf(attr(/<a\b[^>]*>/.exec(link[0])![0], "href"), context.origin);
    const title = stripHtml(link[1]!).slice(0, 300);
    if (!path || !title) continue;

    const target = permalink(path);
    const query = new URLSearchParams(path.split("?")[1] ?? "");
    const refId = target?.refId ?? query.get("ref_id") ?? "";
    if (!/^\d{1,12}$/.test(refId)) continue;
    const type =
      target?.type ??
      (query.get("cmd") === "sendfile"
        ? "file"
        : /^ilWikiHandlerGUI$/i.test(query.get("baseClass") ?? "")
          ? "wiki"
          : "");
    if (type === "fold" || type === "grp" || type === "wiki") {
      containers.push({ type, refId, title });
    } else if (type === "exc") {
      exercises.push({ refId, title });
    } else if (type === "file") {
      // The last entry of a block runs on into the rest of the page.
      const own = chunk.split(/class="[^"]*\bilContainerBlock\b|<aside\b|<footer\b/)[0]!;
      const props = [...own.matchAll(/<span\b[^>]*il_ItemProperty"[^>]*>([^]*?)<\/span>/g)].map(
        (p) => stripHtml(p[1]!),
      );
      const ext = props.find((p) => /^[a-z0-9]{1,8}$/i.test(p) && /[a-z]/i.test(p))?.toLowerCase();
      const modifiedAt = props
        .map((p) => parseIliasDate(p, now, context.timeZone))
        .find((d) => d !== undefined);
      const size = props.map((p) => /^([\d.]+) ([MG])B$/.exec(p)).find((m) => m !== null);
      files.push({
        key: refId,
        title,
        fileName: ext && !title.toLowerCase().endsWith(`.${ext}`) ? `${title}.${ext}` : title,
        path: `/goto.php/file/${refId}/download`,
        ...(modifiedAt ? { modifiedAt } : {}),
        ...(size ? { sizeMb: Number(size[1]) * (size[2] === "G" ? 1024 : 1) } : {}),
      });
    }
  }

  for (const m of html.matchAll(/<a\b[^>]*ilc_flist_a_FileListItemLink[^>]*>([^]*?)<\/a>/g)) {
    const path = pathOf(attr(m[0], "href"), context.origin);
    const id = path && /[?&]file_id=il__file_(\d{1,12})(?:&|$)/.exec(path)?.[1];
    const fileName = stripHtml(m[1]!)
      .replace(/\s*\([\d.,]+\s*(?:Bytes?|[KMG]B)\)$/i, "")
      .slice(0, 300);
    if (!path || !id || !fileName || !isIliasFilePath(path)) continue;
    files.push({
      key: `page_${id}`,
      title: fileName.replace(/\.[a-z0-9]{1,8}$/i, "") || fileName,
      fileName,
      path,
    });
  }
  return { files, containers, exercises };
}

export interface IliasAssignment {
  readonly id: string;
  readonly title: string;
  readonly dueAt?: string;
  readonly submittedAt?: string;
  /** The assignment's own page, which lists corrections. ILIAS only accepts the link it wrote itself. */
  readonly pagePath?: string;
}

/**
 * Assignments on an exercise's overview. The first property is the deadline ("Abgabetermin", later "Beendet am"), or
 * the start of one that has not opened; ILIAS hides the deadline of those, so they are left out.
 */
export function parseIliasExercise(
  html: string,
  context: IliasDriverConfig,
  now: Date,
): IliasAssignment[] {
  return html
    .split(/<li\b[^>]*\bil-std-item-container\b[^>]*>/)
    .slice(1)
    .flatMap((chunk): IliasAssignment[] => {
      const heading = /<h4\b[^>]*il-item-title[^>]*>([^]*?)<\/h4>/.exec(chunk)?.[1] ?? "";
      const id = /[?&;]ass_id=(\d{1,12})\b/.exec(heading)?.[1];
      const title = stripHtml(heading).slice(0, 240);
      const props = [
        ...chunk.matchAll(
          /il-item-property-name"[^>]*>([^]*?)<\/span>\s*<span\b[^>]*il-item-property-value"[^>]*>([^]*?)<\/span>/g,
        ),
      ].map((m) => [stripHtml(m[1]!), stripHtml(m[2]!)] as const);
      if (!id || !title || /^start/i.test(props[0]?.[0] ?? "")) return [];
      const date = (text: string | undefined) => parseIliasDate(text ?? "", now, context.timeZone);
      const dueAt = date(props[0]?.[1]);
      const submittedAt = date(
        props.find(([name]) => /letzten Abgabe|last submission/i.test(name))?.[1],
      );
      const link = pathOf(attr(/<a\b[^>]*>/.exec(heading)?.[0] ?? "", "href"), context.origin);
      return [
        {
          id,
          title,
          ...(dueAt ? { dueAt } : {}),
          ...(submittedAt ? { submittedAt } : {}),
          ...(link && isIliasPagePath(link) ? { pagePath: link } : {}),
        },
      ];
    });
}

/** Files the tutor returned for one assignment, such as the corrected sheet. ILIAS lists each of them twice. */
export function parseIliasFeedback(
  html: string,
  context: IliasDriverConfig,
  assignmentId: string,
): Array<{ fileName: string; path: string }> {
  const files = new Map<string, string>();
  for (const [tag] of html.matchAll(/<a\b[^>]*\bdownloadFeedbackFile\b[^>]*>/g)) {
    const path = pathOf(attr(tag, "href"), context.origin);
    if (!path || !isIliasFilePath(path)) continue;
    const params = new URLSearchParams(path.split("?")[1]);
    const fileName = params.get("file");
    if (fileName && params.get("ass_id") === assignmentId) files.set(fileName, path);
  }
  return [...files].map(([fileName, path]) => ({ fileName, path }));
}
