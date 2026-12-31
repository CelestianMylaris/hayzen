import type { IsoDate } from "@hayzen/contracts";
import type { CoursePointsConfig } from "./course-points.js";
import { elementBlocks, stripHtml, validateIsoDate } from "./html-text.js";
import { localDateTimeToUtcMs } from "./time.js";

/** A course that publishes its sheets on a public page instead of the LMS. Only this page and PDFs below it are read. */
export interface CoursePageConfig {
  /** Stable part of the course ID. */
  readonly key: string;
  readonly code: string;
  readonly name: string;
  /** As the LMS names it, so the course is archived with the others: "WiSe 2026/27". */
  readonly term: string;
  readonly url: string;
  /** Where sheets are handed in and graded, when Hayzen can read it. Needs its own sign-in. */
  readonly points?: CoursePointsConfig;
}

export interface CoursePageMaterial {
  readonly key: string;
  readonly title: string;
  readonly folder: string;
  readonly url: string;
  /** PDFs are downloaded; everything else opens in the browser. */
  readonly isFile: boolean;
}

export interface CoursePageAssessment {
  readonly key: string;
  readonly title: string;
  readonly kind: "Assignment" | "Exam";
  /** An ISO instant, or a plain date when the page gives no time. */
  readonly due: string;
  readonly dueText: string;
  /** Where the sheet is handed in. */
  readonly url?: string;
}

/** Transport allowlist: PDFs in the folder named like the page ("/x/eidp.html" → "/x/eidp/…"). */
export function isCoursePageFileUrl(url: string, page: CoursePageConfig): boolean {
  try {
    const { href, search, hash, username, pathname } = new URL(url);
    return (
      href.startsWith(page.url.replace(/\.html$/, "/")) &&
      !search &&
      !hash &&
      !username &&
      /^[\w./-]+\.pdf$/i.test(pathname)
    );
  } catch {
    return false;
  }
}

const slug = (text: string) =>
  text
    .replace(/[^a-z0-9]+/gi, "_")
    .replace(/^_|_$/g, "")
    .toLowerCase()
    .slice(-100);

/** "Di 27.10.26 10:00" or "15.02.2027". */
function parseDate(text: string, tz: string): { date: IsoDate; due: string } | null {
  const m = /(?<!\d)(\d{1,2})\.(\d{1,2})\.(?:20)?(\d{2})(?!\d)(?:,?\s+(\d{1,2}):(\d{2}))?/.exec(
    text,
  );
  const date = m && validateIsoDate(`20${m[3]}`, m[2]!, m[1]!);
  if (!date) return null;
  if (m[4] === undefined || Number(m[4]) > 23 || Number(m[5]) > 59) return { date, due: date };
  const ms = localDateTimeToUtcMs(date, Number(m[4]), Number(m[5]), 0, tz);
  return { date, due: new Date(ms).toISOString() };
}

function linksIn(cell: string, page: CoursePageConfig): Array<{ text: string; url: string }> {
  return [...cell.matchAll(/<a\b[^>]*?\shref="([^"]*)"[^>]*>([^]*?)<\/a>/gi)].flatMap((m) => {
    try {
      const url = new URL(m[1]!.replace(/&amp;/g, "&"), page.url);
      const text = stripHtml(m[2]!).slice(0, 120);
      return url.protocol === "https:" && url.href.length <= 600 && text
        ? [{ text, url: url.href }]
        : [];
    } catch {
      return [];
    }
  });
}

/**
 * Reads the lecture and exercise tables of a Freiburg Programming Languages course page, and the exam date below them.
 * Columns are found by their German headings.
 */
export function parseCoursePage(
  html: string,
  page: CoursePageConfig,
  tz: string,
): { materials: CoursePageMaterial[]; assessments: CoursePageAssessment[] } {
  const materials = new Map<string, CoursePageMaterial>();
  const assessments = new Map<string, CoursePageAssessment>();
  const add = (link: { text: string; url: string }, folder: string, topic = "") => {
    const { host, pathname, search } = new URL(link.url);
    const base = new URL(page.url.replace(/\.html$/, "/"));
    const key = slug(
      host === base.host && pathname.startsWith(base.pathname)
        ? pathname.slice(base.pathname.length)
        : host + pathname + search,
    );
    if (!key || materials.has(key)) return;
    materials.set(key, {
      key,
      title: topic ? `${link.text} · ${topic}`.slice(0, 300) : link.text,
      folder,
      url: link.url,
      isFile: isCoursePageFileUrl(link.url, page),
    });
  };

  for (const table of elementBlocks(html, "table")) {
    const headings = [...elementBlocks(table.body, "th")].map((h) =>
      stripHtml(h.body).toLowerCase(),
    );
    for (const row of elementBlocks(table.body, "tr")) {
      const cells = [...elementBlocks(row.body, "td")].map((c) => c.body);
      const cell = (heading: string) => cells[headings.indexOf(heading)] ?? "";
      if (headings.includes("abgabe")) {
        const sheet = linksIn(cell("übungsblatt"), page)[0];
        const title = sheet?.text ?? stripHtml(cell("übungsblatt")).slice(0, 120);
        const dueText = stripHtml(cell("abgabe")).slice(0, 200);
        const due = parseDate(dueText, tz);
        const handIn = linksIn(cell("abgabe"), page)[0]?.url;
        if (title && due)
          assessments.set(slug(title), {
            key: slug(title),
            title,
            kind: "Assignment",
            due: due.due,
            dueText,
            ...(handIn ? { url: handIn } : {}),
          });
        if (sheet) add(sheet, "Übungen");
        for (const quiz of linksIn(cell("quiz"), page)) add(quiz, "Übungen");
      } else if (headings.includes("thema")) {
        const topic = stripHtml(cell("thema"));
        const date = stripHtml(cell("datum")).replace(/^\p{L}+\s+/u, "");
        for (const link of linksIn(cell("material"), page)) add(link, "Vorlesung", topic);
        for (const { url } of linksIn(cell("aufzeichnung"), page))
          add({ text: `Aufzeichnung ${date}`, url }, "Aufzeichnungen", topic);
      }
    }
  }

  const exam = /\bKlausur\s+findet\s+am\s+[\d.]+[^.]{0,120}/.exec(stripHtml(html))?.[0];
  const examDate = exam && parseDate(exam, tz);
  if (examDate)
    assessments.set("klausur", {
      key: "klausur",
      title: "Klausur",
      kind: "Exam",
      due: examDate.due,
      dueText: exam.trim(),
    });
  return { materials: [...materials.values()], assessments: [...assessments.values()] };
}
