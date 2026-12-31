import type { Course } from "@hayzen/contracts";
import type { UniversityProfile } from "./universities.js";

/** The submission site of a Freiburg Programming Languages course: Forgejo plus their own points service. */
export interface CoursePointsConfig {
  /** Host shown to the student. */
  readonly name: string;
  /** The points service. Only JSON reads of the student's own record go there. */
  readonly origin: string;
  /** Forgejo, where the student's repository lives. */
  readonly repoOrigin: string;
  /** The course's organization on Forgejo: "2026WS-EidP". */
  readonly slug: string;
  /** Presentations in the tutorial needed to pass, from the course page. */
  readonly requiredPresentations?: number;
}

const COURSES_PATH = "/api/users/me/courses";
export const coursePointsMePath = "/api/users/me";

/** The first course page of the university that has a points site. */
export function coursePointsSite(uni: UniversityProfile): CoursePointsConfig | undefined {
  return uni.lms?.driver === "ilias_lms"
    ? uni.lms.coursePages?.find((page) => page.points)?.points
    : undefined;
}

/** Starts the university sign-in and comes back to a page only a signed-in student gets. */
export const coursePointsSignInUrl = (site: CoursePointsConfig) =>
  `${site.origin}/auth/login?next=${encodeURIComponent(site.origin + COURSES_PATH)}`;

export function isCoursePointsHomeUrl(url: string, site: CoursePointsConfig): boolean {
  try {
    const { origin, pathname } = new URL(url);
    return origin === site.origin && pathname === COURSES_PATH;
  } catch {
    return false;
  }
}

/** The student's own record, or null when the account name is not one that is safe to put in a path. */
export function coursePointsPath(
  site: CoursePointsConfig,
  account: string,
  what: "points" | "builds",
): string | null {
  return /^[a-z0-9][a-z0-9_-]{0,38}$/i.test(account)
    ? `/api/courses/${site.slug}/students/${account}/${what}`
    : null;
}

type Json = Readonly<Record<string, unknown>>;
const record = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : []);
const amount = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100_000
    ? value
    : null;
const instant = (value: unknown): string | null => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
};
const sheetNumber = (name: unknown): number | null => {
  const m = typeof name === "string" ? /^exercise-(\d{1,2})$/.exec(name) : null;
  return m ? Number(m[1]) : null;
};

export function parseCoursePointsAccount(data: unknown): string | null {
  const name = record(data).preferred_username;
  return typeof name === "string" && name ? name : null;
}

export interface CoursePointsSheet {
  readonly number: number;
  readonly startsAt: string | null;
  readonly dueAt: string;
  readonly points: number | null;
  readonly maxPoints: number;
  readonly attended: boolean;
}

export interface CoursePoints {
  readonly sheets: CoursePointsSheet[];
  readonly coursework: NonNullable<Course["coursework"]>;
}

/** The points answer, or null when it no longer has the known shape. */
export function parseCoursePoints(
  data: unknown,
  site: CoursePointsConfig,
  account: string,
  now: Date,
): CoursePoints | null {
  const root = record(data);
  const total = record(root.total);
  const tutorial = record(root.tutorial);
  let courseMax = 0;
  const sheets = list(root.exercises).flatMap((e): CoursePointsSheet[] => {
    const number = sheetNumber(e.exercise_name);
    const dueAt = instant(e.end);
    const maxPoints = amount(e.max_points);
    if (number === null || !dueAt || maxPoints === null) return [];
    courseMax += maxPoints + (amount(e.tutorial_points) ?? 0);
    return [
      {
        number,
        startsAt: instant(e.start),
        dueAt,
        points: amount(e.points),
        maxPoints,
        attended: e.tutorial_attended === true,
      },
    ];
  });
  const points = amount(total.points);
  const passPoints = amount(record(root.studienleistung).pass_points);
  if (sheets.length === 0 || points === null || passPoints === null) return null;
  return {
    sheets,
    coursework: {
      points,
      pointsSoFar: amount(total.max_points) ?? 0,
      courseMax,
      passPoints,
      sheetPoints: amount(total.exercise_points) ?? 0,
      tutorialPoints: amount(tutorial.points) ?? 0,
      pendingSheets: amount(root.pending_exercises) ?? 0,
      presentations: amount(tutorial.presentations) ?? 0,
      ...(site.requiredPresentations ? { requiredPresentations: site.requiredPresentations } : {}),
      // A sheet's tutorial counts once the sheet is due.
      tutorials: sheets
        .filter((s) => Date.parse(s.dueAt) <= now.getTime())
        .map((s) => ({ sheet: s.number, attended: s.attended })),
      url: `${site.repoOrigin}/${site.slug}/${account}`,
      observedAt: now.toISOString(),
    },
  };
}

/** Sheets whose last automatic check passed. */
export function parsePassedBuilds(data: unknown): Set<number> {
  return new Set(
    list(record(data).builds).flatMap((b) => {
      const number = sheetNumber(b.exercise);
      return number !== null && b.status === "success" ? [number] : [];
    }),
  );
}

/** Where the student finds their code and the tutor's feedback for one sheet. */
export const courseSheetUrl = (coursework: CoursePoints["coursework"], sheet: number) =>
  `${coursework.url}/src/branch/main/exercise-${String(sheet).padStart(2, "0")}`;
