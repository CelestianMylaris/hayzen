import type { Assessment, Connection, UniversityId } from "@hayzen/contracts";
import { transitionConnection } from "@hayzen/core";
import {
  coursePointsMePath,
  coursePointsPath,
  coursePointsSignInUrl,
  courseSheetUrl,
  parseCoursePoints,
  parseCoursePointsAccount,
  parsePassedBuilds,
  type CoursePoints,
  type CoursePointsConfig,
} from "@hayzen/core/course-points";
import type { BrightspaceBridge, SemesterStore } from "../interfaces.js";

export interface CoursePointsResult extends CoursePoints {
  /** Sheets whose last automatic check passed. */
  readonly passedBuilds: ReadonlySet<number>;
}

/** Reads the signed-in student's own points and records the state of the connection. Null keeps what was saved. */
export async function syncCoursePoints(deps: {
  readonly site: CoursePointsConfig;
  readonly universityId: UniversityId;
  readonly bridge: BrightspaceBridge;
  readonly store: SemesterStore;
  readonly previous: Connection | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<CoursePointsResult | null> {
  const { site, universityId, bridge, store, previous, signal } = deps;
  const now = new Date();
  const at = now.toISOString();
  const fail = async (kind: "needs_reauth" | "error", error: string) => {
    if (!signal?.aborted)
      await store.saveConnection(
        transitionConnection(previous, "course_points", universityId, {
          kind,
          attemptAt: at,
          error,
        })!,
      );
    return null;
  };
  const signedOut = () => fail("needs_reauth", `Sign in to ${site.name} to refresh your points.`);
  const fetchPage = bridge.fetchPortalPage;
  if (!fetchPage) return null;
  const read = async (path: string, freshLogin = false) => {
    const res = await fetchPage(
      universityId,
      {
        // A saved session outlives the university's own, so the sign-in runs again only when it is refused.
        entryUrl: freshLogin ? coursePointsSignInUrl(site) : `${site.origin}${coursePointsMePath}`,
        expectedOrigin: site.origin,
        path,
        ...(freshLogin ? { clearOriginCookiesBeforeEntry: true } : {}),
      },
      signal,
    );
    let data: unknown = null;
    try {
      data = JSON.parse(res.html);
    } catch {
      // Not the JSON this expects; `data` stays null.
    }
    return { status: res.redirectedToSso || res.status === 403 ? 401 : res.status, data };
  };

  let me = await read(coursePointsMePath);
  if (me.status === 401 && !signal?.aborted) me = await read(coursePointsMePath, true);
  if (me.status === 401) return signedOut();
  const account = parseCoursePointsAccount(me.data);
  const pointsPath = account && coursePointsPath(site, account, "points");
  const buildsPath = account && coursePointsPath(site, account, "builds");
  if (!account || !pointsPath || !buildsPath)
    return fail("error", `${site.name} did not answer. Your saved points were kept.`);
  const answer = await read(pointsPath);
  if (answer.status === 401)
    return fail("error", `${site.name} did not show your points. Have you joined the course?`);
  const points = answer.status === 200 ? parseCoursePoints(answer.data, site, account, now) : null;
  if (!points)
    return fail("error", `${site.name} did not return your points. Your saved points were kept.`);
  const builds = await read(buildsPath);
  if (signal?.aborted) return null;
  await store.saveConnection(
    transitionConnection(previous, "course_points", universityId, {
      kind: "connected",
      syncedAt: at,
      courseCount: 1,
    })!,
  );
  return { ...points, passedBuilds: parsePassedBuilds(builds.data) };
}

/** Adds the student's result to a sheet from the public page. */
export function withPoints(
  assessment: Assessment,
  sheet: number,
  result: CoursePointsResult,
  now: Date,
): Assessment {
  const found = result.sheets.find((s) => s.number === sheet);
  if (!found) return assessment;
  const base = { ...assessment, url: courseSheetUrl(result.coursework, sheet) };
  if (found.points !== null && found.maxPoints > 0)
    return {
      ...base,
      submissionTracked: true,
      state: "graded",
      score: Math.min(150, Math.round((found.points / found.maxPoints) * 10_000) / 100),
      displayedGrade: `${found.points} / ${found.maxPoints}`,
    };
  // Students upload in steps, so a passing check says "handed in" only once the deadline is over.
  return Date.parse(found.dueAt) <= now.getTime() && result.passedBuilds.has(sheet)
    ? { ...base, submissionTracked: true, state: "submitted" }
    : base;
}

/** What the points site reported earlier, for a sync that could not read it. */
export function withEarlierPoints(assessment: Assessment, earlier: Assessment): Assessment {
  if (!earlier.submissionTracked) return assessment;
  return {
    ...assessment,
    submissionTracked: true,
    state: earlier.state,
    ...(earlier.lmsReported?.includes("score") ? { score: earlier.score } : {}),
    ...(earlier.displayedGrade ? { displayedGrade: earlier.displayedGrade } : {}),
    ...(earlier.url ? { url: earlier.url } : {}),
  };
}
