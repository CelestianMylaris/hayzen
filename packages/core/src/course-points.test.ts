import { expect, it } from "vitest";
import {
  coursePointsPath,
  coursePointsSignInUrl,
  coursePointsSite,
  courseSheetUrl,
  isCoursePointsHomeUrl,
  parseCoursePoints,
  parsePassedBuilds,
  type CoursePointsConfig,
} from "./course-points.js";
import { getUniversity, platformOf } from "./universities.js";

const site: CoursePointsConfig = {
  name: "git.example.org",
  origin: "https://points.example.org",
  repoOrigin: "https://git.example.org",
  slug: "2026WS-Prog",
  requiredPresentations: 2,
};
const now = new Date("2026-11-05T12:00:00Z");
const exercise = (n: number, end: string, points: number | null, attended: boolean) => ({
  exercise_name: `exercise-0${n}`,
  points,
  max_points: 10,
  tutorial_points: 3,
  tutorial_attended: attended,
  start: "2026-10-21T13:15:00+02:00",
  end,
});
const answer = {
  exercises: [
    exercise(1, "2026-10-27T10:00:00+01:00", 7.5, true),
    exercise(2, "2026-11-03T10:00:00+01:00", null, false),
    exercise(3, "2026-11-10T10:00:00+01:00", null, false),
  ],
  tutorial: { attended: 1, total: 2, points: 3, max_points: 6, presentations: 1 },
  total: { points: 10.5, max_points: 26, exercise_points: 7.5 },
  studienleistung: { pass_points: 19.5 },
  pending_exercises: 1,
};

it("reads points, attendance so far and the pass mark", () => {
  const { sheets, coursework } = parseCoursePoints(answer, site, "ab123", now)!;
  expect(sheets.map((s) => [s.number, s.dueAt, s.points])).toEqual([
    [1, "2026-10-27T09:00:00.000Z", 7.5],
    [2, "2026-11-03T09:00:00.000Z", null],
    [3, "2026-11-10T09:00:00.000Z", null],
  ]);
  expect(coursework).toEqual({
    points: 10.5,
    pointsSoFar: 26,
    courseMax: 39,
    passPoints: 19.5,
    sheetPoints: 7.5,
    tutorialPoints: 3,
    pendingSheets: 1,
    presentations: 1,
    requiredPresentations: 2,
    tutorials: [
      { sheet: 1, attended: true },
      { sheet: 2, attended: false },
    ],
    url: "https://git.example.org/2026WS-Prog/ab123",
    observedAt: now.toISOString(),
  });
  expect(courseSheetUrl(coursework, 1)).toBe(
    "https://git.example.org/2026WS-Prog/ab123/src/branch/main/exercise-01",
  );
});

it("rejects answers of another shape", () => {
  for (const data of [null, [], { message: "Forbidden" }, { ...answer, studienleistung: null }])
    expect(parseCoursePoints(data, site, "ab123", now)).toBeNull();
  expect(parsePassedBuilds({ builds: null })).toEqual(new Set());
});

it("keeps only builds that passed", () => {
  const builds = [
    { exercise: "exercise-01", status: "success" },
    { exercise: "exercise-02", status: "failure" },
    { exercise: "../x", status: "success" },
  ];
  expect(parsePassedBuilds({ builds })).toEqual(new Set([1]));
});

it("only builds paths to one student's record", () => {
  expect(coursePointsPath(site, "ab123", "points")).toBe(
    "/api/courses/2026WS-Prog/students/ab123/points",
  );
  for (const account of ["", "..", "a/b", "a?b", "a%2fb"])
    expect(coursePointsPath(site, account, "points")).toBeNull();
});

it("recognises the end of the sign-in", () => {
  expect(isCoursePointsHomeUrl("https://points.example.org/api/users/me/courses", site)).toBe(true);
  expect(isCoursePointsHomeUrl(coursePointsSignInUrl(site), site)).toBe(false);
  expect(isCoursePointsHomeUrl("https://evil.test/api/users/me/courses", site)).toBe(false);
  expect(coursePointsSite(getUniversity("freiburg"))?.name).toBe("git.proglang.de");
  expect(coursePointsSite(getUniversity("carleton"))).toBeUndefined();
});

it("names the platform a course really runs on, not the university's LMS", () => {
  const freiburg = getUniversity("freiburg");
  expect(platformOf(freiburg, "https://proglang.github.io/teaching/26ws/eidp.html")).toBe(
    "proglang.github.io",
  );
  expect(platformOf(freiburg, "https://sdp.uni-freiburg.de/timeline")).toBe("sdp.uni-freiburg.de");
  expect(platformOf(freiburg, "https://ilias.uni-freiburg.de/go/crs/1")).toBe("ILIAS");
  expect(platformOf(freiburg, undefined)).toBe("ILIAS");
});
