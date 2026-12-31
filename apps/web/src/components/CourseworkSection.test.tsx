import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CourseworkSection } from "./CourseworkSection";

const now = new Date("2026-11-05T12:00:00Z");
const coursework = {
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
};
const text = (c: typeof coursework) =>
  renderToStaticMarkup(<CourseworkSection coursework={c} now={now} />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

it("shows points to pass, attendance and presentations", () => {
  const shown = text(coursework);
  expect(shown).toContain("10.5 of 19.5 points to pass");
  expect(shown).toContain("9 more needed · 1 sheet still being graded");
  expect(shown).toContain("1 of 2 tutorials attended");
  expect(shown).toContain("Presented 1 of 2 required times");
});

it("says when there are enough points", () => {
  expect(text({ ...coursework, points: 20 })).toContain("Enough points to pass");
});
