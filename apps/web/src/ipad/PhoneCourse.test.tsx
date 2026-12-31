import type {
  Assessment,
  AssessmentId,
  Course,
  CourseId,
  CourseMaterial,
  SemesterView,
} from "@hayzen/contracts";
import { parseDueAt } from "@hayzen/core";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { byFolder, comingUp, CourseScreen, workStatus } from "./PhoneCourse";

const tz = "Europe/Berlin";
const now = new Date("2027-01-04T10:00:00Z");
const course: Course = {
  id: "crs_1" as CourseId,
  code: "Algebra I",
  name: "Algebra I für Informatik",
  color: "denim",
  term: "WiSe 2026/27",
  universityId: "freiburg",
  coursework: {
    points: 23,
    pointsSoFar: 52,
    courseMax: 104,
    passPoints: 52,
    sheetPoints: 17,
    tutorialPoints: 6,
    pendingSheets: 0,
    presentations: 1,
    tutorials: [{ sheet: 1, attended: true }],
    url: "https://example.org/repo",
    observedAt: "2027-01-03T10:00:00.000Z",
  },
};
const work = (id: string, due: string, extra: Partial<Assessment> = {}): Assessment => ({
  id: id as AssessmentId,
  courseId: course.id,
  title: `Blatt ${id}`,
  kind: "Assignment",
  due: parseDueAt(due, tz)!,
  weight: null,
  score: null,
  state: "upcoming",
  sourceIds: [],
  ...extra,
});
const semester = {
  courses: [course],
  exams: [],
  assessments: [
    work("3", "2027-01-20T10:00:00+01:00"),
    work("2", "2027-01-12T10:00:00+01:00"),
    work("1", "2026-12-15T10:00:00+01:00", {
      score: 85,
      state: "graded",
      displayedGrade: "17 / 20",
    }),
    // Handed in on paper: a passed date proves nothing.
    work("0", "2026-12-01T10:00:00+01:00", { submissionTracked: false }),
  ],
} as unknown as SemesterView;

it("lists open work of all courses, soonest first", () => {
  expect(comingUp(semester, now, tz).map((x) => x.assessment.title)).toEqual([
    "Blatt 2",
    "Blatt 3",
  ]);
});

it("words a result, a hand-in and a passed date", () => {
  const word = (a: Assessment) => workStatus(a, now, tz).word;
  expect(word(semester.assessments[2]!)).toBe("17 / 20");
  expect(word(semester.assessments[3]!)).toBe("Past");
  expect(word(work("x", "2026-12-15T10:00:00+01:00", { state: "submitted" }))).toBe("Submitted");
  expect(word(work("x", "2027-01-05T10:00:00+01:00"))).toBe("Tomorrow");
});

it("shows a course's points, open sheets before finished ones, and its files", () => {
  const html = renderToStaticMarkup(
    <CourseScreen course={course} semester={semester} now={now} tz={tz} files={<p>FILES</p>} />,
  );
  const order = ["23 of 52 points to pass", "Blatt 2", "Blatt 3", "Blatt 1", "Blatt 0", "FILES"];
  const at = order.map((text) => html.indexOf(text));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});

it("groups files by folder, sorted by number", () => {
  const file = (title: string, modulePath?: string, sourceKind = "ilias_file") =>
    ({ title, modulePath, sourceKind }) as unknown as CourseMaterial;
  const folders = byFolder([
    file("Blatt 10", "Blätter"),
    file("Blatt 9", "Blätter"),
    file("Skript"),
    file("Notizen", "Blätter", "notebook"),
  ]);
  expect(folders.map(([name, list]) => [name, list.map((m) => m.title)])).toEqual([
    ["", ["Skript"]],
    ["Blätter", ["Blatt 9", "Blatt 10"]],
  ]);
});

it("shows an exam that names only its course code, without a made-up time", () => {
  const exams = [
    {
      id: "ex_1",
      courseCode: course.code,
      examType: "Final",
      date: "2027-03-03",
      startTime: "09:00",
      endTime: "11:00",
      deferral: { originalDate: "2027-02-20", status: "submitted", timeTba: true },
    },
  ];
  const html = renderToStaticMarkup(
    <CourseScreen
      course={course}
      semester={{ ...semester, exams } as unknown as SemesterView}
      now={now}
      tz={tz}
      files={null}
    />,
  );
  expect(html).toContain("(tentative)");
  expect(html).toContain("Time TBA");
  expect(html).not.toContain("9:00");
});

it("keeps the desktop store out of the phone's points card", () => {
  // The store reaches a font chunk the offline shell cannot list, which fails the build.
  for (const name of ["CourseworkSection", "section"]) {
    const source = readFileSync(new URL(`../components/${name}.tsx`, import.meta.url), "utf8");
    expect(source).not.toMatch(/components\/bits|state\/store/);
  }
});
