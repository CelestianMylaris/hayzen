import type { Assessment } from "@hayzen/contracts";
import { stripHtml, validateIsoDate } from "./html-text.js";
import { parseGermanSemester } from "./ilias.js";
import { localDateTimeToUtcMs } from "./time.js";
import type { UniversityProfile } from "./universities.js";

/** The website of Freiburg's System Design Projekt. It has its own sign-in and follows the current semester itself. */
export interface SdpSiteConfig {
  /** Host shown to the student. */
  readonly name: string;
  readonly origin: string;
  /** Where the site's short-lived download links point. */
  readonly filesOrigin: string;
}

export const sdpTimelinePath = "/timeline/__data.json";
export const sdpMaterialsPath = "/materials/__data.json";

export function sdpSite(uni: UniversityProfile): SdpSiteConfig | undefined {
  return uni.lms?.driver === "ilias_lms" ? uni.lms.sdp : undefined;
}

/** Signed-out visitors are sent to the sign-in page and come back here. */
export const sdpSignInUrl = (site: SdpSiteConfig) => `${site.origin}/timeline`;

/** A page without scripts, so reading data does not start the site's app in the hidden window. */
export const sdpEntryUrl = (site: SdpSiteConfig) => `${site.origin}/robots.txt`;

export function isSdpHomeUrl(url: string, site: SdpSiteConfig): boolean {
  try {
    const { origin, pathname } = new URL(url);
    return origin === site.origin && pathname === "/timeline";
  } catch {
    return false;
  }
}

type Json = Readonly<Record<string, unknown>>;
const record = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);
const text = (value: unknown): string => (typeof value === "string" ? stripHtml(value) : "");
const uuid = (value: unknown): string | null =>
  typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    ? value.toLowerCase()
    : null;
const instant = (value: unknown): string | null => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const clock = (value: unknown): string | null =>
  (typeof value === "string" && /^((?:[01]\d|2[0-3]):[0-5]\d)(?::\d\d)?$/.exec(value)?.[1]) || null;
const isoDate = (value: unknown): string | null => {
  const m = typeof value === "string" ? /^(\d{4})-(\d\d)-(\d\d)/.exec(value) : null;
  return (m && validateIsoDate(m[1]!, m[2]!, m[3]!)) || null;
};

type PageData =
  | { readonly kind: "data"; readonly data: Json }
  | { readonly kind: "signed_out" }
  | { readonly kind: "unreadable" };

/**
 * Reads named fields of a SvelteKit `__data.json` answer: a flat array in which objects and arrays hold the positions
 * of their values. The same answer carries the session tokens, so only the named fields are ever unpacked.
 */
function readPageData(body: string, fields: readonly string[]): PageData {
  let root: Json;
  try {
    root = record(JSON.parse(body));
  } catch {
    return { kind: "unreadable" };
  }
  if (root.type === "redirect")
    return typeof root.location === "string" && /^\/auth(?:[/?]|$)/.test(root.location)
      ? { kind: "signed_out" }
      : { kind: "unreadable" };
  const page = list(root.nodes).at(-1);
  if (root.type !== "data" || page?.type !== "data" || !Array.isArray(page.data))
    return { kind: "unreadable" };
  const flat: readonly unknown[] = page.data;
  const seen = new Map<number, unknown>();
  const unpack = (index: unknown): unknown => {
    if (typeof index !== "number" || index < 0) return null;
    if (seen.has(index)) return seen.get(index);
    const value = flat[index];
    if (Array.isArray(value)) {
      // A leading name marks a special value, such as ["Date", "2027-01-08T…"].
      if (typeof value[0] === "string") return value[0] === "Date" ? value[1] : null;
      const out: unknown[] = [];
      seen.set(index, out);
      for (const item of value) out.push(unpack(item));
      return out;
    }
    if (typeof value !== "object" || value === null) return value;
    const out: Record<string, unknown> = Object.create(null);
    seen.set(index, out);
    for (const [key, item] of Object.entries(value)) out[key] = unpack(item);
    return out;
  };
  const top = record(flat[0]);
  if (!fields.every((field) => field in top)) return { kind: "unreadable" };
  return {
    kind: "data",
    data: Object.fromEntries(fields.map((field) => [field, unpack(top[field])])),
  };
}

export interface SdpWorkItem {
  readonly id: string;
  readonly title: string;
  readonly kind: Extract<Assessment["kind"], "Assignment" | "Project">;
  /** An ISO instant, or a plain date when the site gives no exact time. */
  readonly due: string;
  /** What the site says about it, in its own words. */
  readonly quote: string;
  readonly state: "upcoming" | "submitted" | "passed" | "failed" | "excused";
  /** Whether the site can tell if this is done. */
  readonly tracked: boolean;
  readonly submittedAt?: string;
  /** Path of the page where it is handed in or described. */
  readonly page: "/group" | "/timeline";
}

/** Optional supervised hours at the test track, every week from the first date to the last. */
export interface SdpSession {
  readonly id: string;
  readonly firstDate: string;
  readonly lastDate: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly location: string;
}

export interface SdpTimeline {
  /** As ILIAS names it: "WiSe 2026/27". */
  readonly term: string;
  readonly work: SdpWorkItem[];
  readonly sessions: SdpSession[];
}

export type SdpTimelineAnswer =
  | { readonly kind: "ok"; readonly timeline: SdpTimeline }
  /** Signed in, but not a participant this semester. */
  | { readonly kind: "not_enrolled" }
  | { readonly kind: "signed_out" }
  | { readonly kind: "unreadable" };

interface WorkRule {
  /** The appointment of the student's own group replaces the general time. */
  readonly appointment?: string;
  /** Every one must be true to pass; one that is false means not passed. */
  readonly results?: readonly string[];
  /** Any one of them shows that it is done. */
  readonly doneWhen?: readonly string[];
  readonly onlyIfReportFailed?: boolean;
}

const UPLOAD_RULES: Readonly<Record<string, WorkRule>> = {
  milestoneCode: {
    appointment: "milestone",
    results: ["milestone_attendance", "milestone_robot"],
  },
  report: { results: ["report"] },
};

/** Entries without an upload. The site has no field that tells them apart, so they are found by title. */
const TITLE_RULES: ReadonlyArray<readonly [RegExp, WorkRule]> = [
  [/^Gruppenbildung/i, { doneWhen: ["group_id"] }],
  [/^Kastenausgabe/i, { appointment: "borrowBox", doneWhen: ["box_id", "box_returned"] }],
  [/^Kastenrückgabe/i, { doneWhen: ["box_returned"] }],
  [/^Wettbewerb/i, { results: ["contest_attendance", "contest_robot"] }],
  [/^Abgabe\b.*überarbeitet/i, { onlyIfReportFailed: true }],
];

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The site lists every date on its own. A week without a session starts a new run. */
function weeklyRuns(dates: readonly SdpSession[]): SdpSession[] {
  const runs: SdpSession[] = [];
  for (const next of dates.toSorted((a, b) => a.firstDate.localeCompare(b.firstDate))) {
    const at = runs.findIndex(
      (run) =>
        addDays(run.lastDate, 7) === next.firstDate &&
        run.startTime === next.startTime &&
        run.endTime === next.endTime &&
        run.location === next.location,
    );
    if (at < 0) runs.push(next);
    else runs[at] = { ...runs[at]!, lastDate: next.lastDate };
  }
  return runs;
}

/** Uploads carry their time in the name: "…_2026-12-08T16-54-35-459Z.zip". */
function uploadTime(key: string): string | null {
  const m = /_(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3}Z)\.\w+$/.exec(key);
  return m && instant(`${m[1]}:${m[2]}:${m[3]}.${m[4]}`);
}

export function parseSdpTimeline(body: string, tz: string, now: Date): SdpTimelineAnswer {
  const page = readPageData(body, [
    "timelineItems",
    "my_current_profile",
    "competitionStart",
    "excludedUploads",
    "webpage_control",
  ]);
  if (page.kind !== "data") return page;
  const { data } = page;
  if (!Array.isArray(data.timelineItems)) return { kind: "unreadable" };
  const me = record(data.my_current_profile);
  if (typeof me.semester_name !== "string") return { kind: "not_enrolled" };
  const term = parseGermanSemester(me.semester_name, tz)?.label;
  if (!term) return { kind: "unreadable" };

  const uploads = record(me.groups_uploads);
  const excluded = record(data.excludedUploads);
  const reportHidden =
    record(list(data.webpage_control).find((c) => c.id === "reportUpload")?.data).showFeedback ===
    false;
  // The site hides the report's result until all groups get theirs.
  const result = (field: string) => (field === "report" && reportHidden ? null : me[field]);
  const appointment = (type: string) =>
    instant(list(me.appointments).find((a) => a.type === type)?.datetime);
  const at = (date: string, time: string) => {
    const [hour, minute] = time.split(":").map(Number);
    return new Date(localDateTimeToUtcMs(date, hour!, minute!, 0, tz)).toISOString();
  };
  const shown = (value: string) =>
    new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: tz })
      .format(new Date(value))
      .concat(" Uhr");

  const work: SdpWorkItem[] = [];
  const sessions: SdpSession[] = [];
  for (const item of list(data.timelineItems)) {
    const id = uuid(item.id);
    const title = text(item.title).slice(0, 240);
    const date = isoDate(item.date);
    if (!id || !title || !date) continue;
    const startTime = clock(item.time);
    const endTime = clock(item.end_time);
    const location = text(item.location).slice(0, 180);
    if (item.kind === "betreuung") {
      if (startTime && endTime)
        sessions.push({ id, firstDate: date, lastDate: date, startTime, endTime, location });
      continue;
    }

    const upload = typeof item.upload_path === "string" ? item.upload_path : null;
    const rule = upload
      ? UPLOAD_RULES[upload]
      : TITLE_RULES.find(([pattern]) => pattern.test(title))?.[1];
    if (!upload && !rule && item.is_deadline !== true && item.attendance_required !== true)
      continue;
    if (rule?.onlyIfReportFailed && result("report") !== false) continue;

    const own = rule?.appointment ? appointment(rule.appointment) : null;
    const isContest = /^Wettbewerb/i.test(title);
    const start = isContest ? instant(data.competitionStart) : null;
    // An upload stays open until the end; anything else is a time to be there.
    const day = (upload && isoDate(item.end_date)) || date;
    const time = (upload && endTime) || startTime;
    const due = own ?? start ?? (time && item.date_approximate !== true ? at(day, time) : day);
    // Results are entered by hand, so a false one counts only once the whole entry is over, for every group.
    const lastDay = isoDate(item.end_date) ?? date;
    const isOver = Date.parse(at(lastDay, endTime ?? "23:59")) < now.getTime();

    const results = (rule?.results ?? []).map(result);
    const key = upload && typeof uploads[upload] === "string" ? uploads[upload] : null;
    const state: SdpWorkItem["state"] =
      results.length > 0 && results.every((r) => r === true)
        ? "passed"
        : isOver && results.includes(false)
          ? "failed"
          : upload && excluded[upload] === true
            ? "excused"
            : key || rule?.doneWhen?.some((field) => Boolean(me[field]))
              ? "submitted"
              : "upcoming";
    const submittedAt = key && uploadTime(key);
    const pitch = isContest ? appointment("pitch") : null;
    work.push({
      id,
      title,
      kind: item.attendance_required === true ? "Project" : "Assignment",
      due,
      quote: [
        `${title}: ${due.length === 10 ? `ca. ${due}` : shown(due)}`,
        own && "Termin der eigenen Gruppe",
        start && "Start des eigenen Roboters",
        pitch && `Pitch: ${shown(pitch)}`,
        location,
        item.attendance_required === true && "Anwesenheitspflicht",
        text(item.warning),
        text(item.details),
        text(item.upload_text),
      ]
        .filter(Boolean)
        .join(" · ")
        .slice(0, 4000),
      state,
      tracked: upload !== null || state !== "upcoming",
      ...(submittedAt ? { submittedAt } : {}),
      page: upload ? "/group" : "/timeline",
    });
  }
  return { kind: "ok", timeline: { term, work, sessions: weeklyRuns(sessions) } };
}

export interface SdpMaterial {
  readonly id: string;
  readonly title: string;
  readonly folder: string;
  readonly fileName: string;
  /** Files are downloaded; everything else opens in the browser. */
  readonly isFile: boolean;
  readonly url: string;
  readonly modifiedAt?: string;
}

const READABLE_FILE = /\.(?:pdf|png|jpe?g)$/i;

/** The files and links of the materials page, without those for the other robot model. Null when it is not readable. */
export function parseSdpMaterials(body: string, site: SdpSiteConfig): SdpMaterial[] | null {
  const page = readPageData(body, ["sections", "entries", "my_current_profile"]);
  if (page.kind !== "data" || !Array.isArray(page.data.entries)) return null;
  const sections = new Map(
    list(page.data.sections).map((s) => [s.id, text(s.title).slice(0, 200)] as const),
  );
  const model = text(record(page.data.my_current_profile).robot_model).toLowerCase();
  const otherModel = (tab: unknown) =>
    (model === "nxt" && tab === "ev3") || (model === "ev3" && tab === "nxt");
  return list(page.data.entries).flatMap((entry): SdpMaterial[] => {
    const id = uuid(entry.id);
    const folder = sections.get(entry.section_id);
    // The site hides a section by leaving it out while still listing its entries.
    if (!id || folder === undefined || otherModel(entry.tab)) return [];
    const modifiedAt = instant(entry.updated_at);
    const base = { id, folder, ...(modifiedAt ? { modifiedAt } : {}) };
    if (entry.kind === "link" && typeof entry.url === "string") {
      try {
        const url = new URL(entry.url, site.origin);
        const title = (text(entry.title) || url.hostname).slice(0, 300);
        return url.protocol === "https:" && url.href.length <= 2000
          ? [{ ...base, title, fileName: title, isFile: false, url: url.href }]
          : [];
      } catch {
        return [];
      }
    }
    if ((entry.kind !== "file" && entry.kind !== "image") || typeof entry.file_path !== "string")
      return [];
    const fileName = (text(entry.file_name) || entry.file_path.split("/").at(-1)!)
      .replace(/[\\/\p{Cc}]+/gu, "_")
      .slice(0, 300);
    if (!fileName) return [];
    return [
      {
        ...base,
        title: (text(entry.title) || fileName).slice(0, 300),
        fileName,
        isFile: READABLE_FILE.test(fileName),
        // Download links expire within the hour, so the page that hands them out is kept instead.
        url: `${site.origin}/materials`,
      },
    ];
  });
}

/** A fresh download link for one entry. Null when the file is gone, or the link leaves the site's file store. */
export function sdpFileUrl(
  body: string,
  entryId: string,
  site: SdpSiteConfig,
): { readonly kind: "ok"; readonly url: string } | { readonly kind: "signed_out" } | null {
  const page = readPageData(body, ["entries", "signedUrls"]);
  if (page.kind === "signed_out") return page;
  if (page.kind !== "data") return null;
  const path = list(page.data.entries).find((e) => uuid(e.id) === entryId)?.file_path;
  const signed = typeof path === "string" ? record(page.data.signedUrls)[path] : null;
  if (typeof signed !== "string") return null;
  try {
    const url = new URL(signed);
    return url.origin === site.filesOrigin &&
      url.pathname.startsWith("/storage/v1/object/sign/materials/")
      ? { kind: "ok", url: url.href }
      : null;
  } catch {
    return null;
  }
}
