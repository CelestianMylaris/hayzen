import { expect, it } from "vitest";
import { isCoursePageFileUrl, parseCoursePage, type CoursePageConfig } from "./course-page.js";

const page: CoursePageConfig = {
  key: "prog",
  code: "Prog",
  name: "Programmieren",
  term: "WiSe 2026/27",
  url: "https://example.org/teaching/prog.html",
};

const table = (heads: string[], ...rows: string[][]) =>
  `<table><thead><tr>${heads.map((h) => `<th style="x">${h}</th>`).join("")}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td style="x">${c}</td>`).join("")}</tr>`)
    .join("")}</tbody></table>`;

const lectures = table(
  ["Datum", "Thema", "Material", "Aufzeichnung"],
  [
    "Di 03.11.26",
    "Schleifen &amp; mehr",
    '<a href="prog/slides/i05.pdf">i05</a>, <a href="prog/setup/setup.html">Setup</a>',
    '<a href="https://video.example/v?a=1&amp;b=2">yt</a> (ohne Ton)',
  ],
  ["Mi 04.11.26", "Schleifen", '<a href="prog/slides/i05.pdf">i05</a>', "Aufnahmefehler"],
);
const sheets = table(
  ["Datum", "Abgabe", "Übungsblatt", "Quiz"],
  [
    "Mi 21.10.26",
    'Di 27.10.26 10:00 über <a href="https://git.example/course">Git</a>',
    '<a href="prog/sheets/sheet01.pdf">Blatt01</a>',
    '<a href="prog/quizzes/quiz01.html">Quiz01</a>',
  ],
  ["Mi 23.12.26", "Di 20.10.26 10:00", "Blatt02", ""],
  ["Mi 23.12.26", "wird bekannt gegeben", "Blatt03", ""],
);

it("reads sheets, lecture files, recordings and the exam", () => {
  const html = `${lectures}${sheets}<p>Es muss die Klausur bestanden werden.\nDie Klausur findet am 15.02.2027 am Computer statt.\nSie dauert.</p>`;
  const { materials, assessments } = parseCoursePage(html, page, "Europe/Berlin");
  expect(assessments).toEqual([
    {
      key: "blatt01",
      title: "Blatt01",
      kind: "Assignment",
      due: "2026-10-27T09:00:00.000Z",
      dueText: "Di 27.10.26 10:00 über Git",
      url: "https://git.example/course",
    },
    // Still summer time.
    expect.objectContaining({ key: "blatt02", due: "2026-10-20T08:00:00.000Z" }),
    {
      key: "klausur",
      title: "Klausur",
      kind: "Exam",
      due: "2027-02-15",
      dueText: "Klausur findet am 15.02.2027 am Computer statt",
    },
  ]);
  expect(materials.map((m) => [m.key, m.title, m.folder, m.isFile])).toEqual([
    ["slides_i05_pdf", "i05 · Schleifen & mehr", "Vorlesung", true],
    ["setup_setup_html", "Setup · Schleifen & mehr", "Vorlesung", false],
    [
      "video_example_v_a_1_b_2",
      "Aufzeichnung 03.11.26 · Schleifen & mehr",
      "Aufzeichnungen",
      false,
    ],
    ["sheets_sheet01_pdf", "Blatt01", "Übungen", true],
    ["quizzes_quiz01_html", "Quiz01", "Übungen", false],
  ]);
});

it("finds nothing on an unrelated page", () => {
  expect(parseCoursePage("<h1>Not found</h1>", page, "Europe/Berlin")).toEqual({
    materials: [],
    assessments: [],
  });
});

it("downloads only PDFs that belong to the page", () => {
  const ok = "https://example.org/teaching/prog/sheets/sheet01.pdf";
  expect(isCoursePageFileUrl(ok, page)).toBe(true);
  for (const url of [
    "http://example.org/teaching/prog/a.pdf",
    "https://example.org.evil.test/teaching/prog/a.pdf",
    "https://example.org/teaching/prog/../../other/a.pdf",
    "https://example.org/teaching/other/a.pdf",
    `${ok}?next=1`,
    "https://example.org/teaching/prog/setup.html",
    "nonsense",
  ])
    expect(isCoursePageFileUrl(url, page)).toBe(false);
});
