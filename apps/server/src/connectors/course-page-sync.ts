import type {
  Assessment,
  AssessmentId,
  Course,
  CourseId,
  CourseMaterial,
  MaterialId,
  Source,
  SourceId,
  UniversityId,
} from "@hayzen/contracts";
import { parseDueAt } from "@hayzen/core";
import { withPoints, type CoursePointsResult } from "./course-points-sync.js";
import {
  isCoursePageFileUrl,
  parseCoursePage,
  type CoursePageAssessment,
  type CoursePageConfig,
} from "@hayzen/core/course-page";
import type { CoursePointsConfig } from "@hayzen/core/course-points";

const MAX_PAGE_BYTES = 4 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** Reads a public address without cookies or redirects. Status 0 means it could not be reached, or was too large. */
export async function fetchPublic(url: string, maxBytes: number, signal?: AbortSignal) {
  const failed = { status: 0, bytes: Buffer.alloc(0), contentType: "" };
  try {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(url, {
      redirect: "error",
      credentials: "omit",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (res.body)
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) return failed;
        chunks.push(chunk);
      }
    return {
      status: res.status,
      bytes: Buffer.concat(chunks),
      contentType: res.headers.get("content-type") ?? "",
    };
  } catch {
    return failed;
  }
}

/** Downloads a PDF listed on one of the university's course pages, or returns null for any other address. */
export async function fetchCoursePageFile(
  url: string,
  pages: readonly CoursePageConfig[],
  maxBytes: number,
  signal?: AbortSignal,
) {
  if (!pages.some((page) => isCoursePageFileUrl(url, page))) return null;
  return { ...(await fetchPublic(url, maxBytes, signal)), redirectedToSso: false };
}

/** One course from its public page. `read` is false when the page is unreachable or no longer has the known layout. */
export async function readCoursePage(
  page: CoursePageConfig,
  universityId: UniversityId,
  timeZone: string,
  observedAt: string,
  signal?: AbortSignal,
  readPoints?: (site: CoursePointsConfig) => Promise<CoursePointsResult | null>,
) {
  // Shares the ILIAS prefix so the course is archived together with the ILIAS courses of its semester.
  const courseId = `course_ilias_${universityId}_page_${page.key}` as CourseId;
  const suffix = `${universityId}_${page.key}`;
  const course: Course = {
    id: courseId,
    universityId,
    code: page.code,
    name: page.name,
    color: "ochre",
    term: page.term,
    lmsUrl: page.url,
  };
  const res = await fetchPublic(page.url, MAX_PAGE_BYTES, signal);
  const parsed =
    res.status === 200 ? parseCoursePage(res.bytes.toString("utf8"), page, timeZone) : null;
  const points = page.points && readPoints ? await readPoints(page.points) : null;
  const now = new Date(observedAt);
  const sheetOf = (key: string) => Number(/^blatt_?(\d{1,2})$/.exec(key)?.[1] ?? NaN);
  const listed = parsed?.assessments ?? [];
  // The points site also knows the dates of sheets the public page does not list yet.
  const later = (points?.sheets ?? [])
    .filter((s) => !listed.some((item) => sheetOf(item.key) === s.number))
    .map((s) => {
      const title = `Blatt${String(s.number).padStart(2, "0")}`;
      return {
        key: title.toLowerCase(),
        title,
        kind: "Assignment" as const,
        due: s.dueAt,
        dueText: "",
        availableFrom: s.startsAt ?? undefined,
      };
    });
  const rows = [...listed, ...later].map(
    (item: CoursePageAssessment & { availableFrom?: string | undefined }) => {
      const sourceId = `src_course_page_${suffix}_${item.key}` as SourceId;
      const due = parseDueAt(item.due, timeZone);
      const availableFrom = parseDueAt(item.availableFrom, timeZone);
      const plain: Assessment = {
        id: `asmt_ilias_${suffix}_${item.key}` as AssessmentId,
        courseId,
        title: item.title,
        kind: item.kind,
        ...(due ? { due } : {}),
        ...(availableFrom ? { availableFrom } : {}),
        // The public page cannot show whether this student handed the sheet in.
        submissionTracked: false,
        state: "upcoming",
        url: item.url ?? page.url,
        weight: null,
        score: null,
        sourceIds: [sourceId],
      };
      const assessment = points ? withPoints(plain, sheetOf(item.key), points, now) : plain;
      const sheet = points?.sheets.find((s) => s.number === sheetOf(item.key));
      const source: Source = {
        id: sourceId,
        courseId,
        kind: "course_page",
        title: item.title,
        quote: [
          item.dueText || `Due ${item.due}`,
          assessment.displayedGrade && `Points: ${assessment.displayedGrade}`,
          sheet &&
            Date.parse(sheet.dueAt) <= now.getTime() &&
            `Tutorial: ${sheet.attended ? "attended" : "no attendance recorded"}`,
        ]
          .filter(Boolean)
          .join(" · "),
        url: points && sheet && !listed.includes(item) ? assessment.url! : page.url,
        location: `Course page${points && sheet && page.points ? ` and ${page.points.name}` : ""} · ${page.code}`,
        observedAt,
        authority: "official",
      };
      return { assessment, source };
    },
  );
  const materials = (parsed?.materials ?? []).map((item): CourseMaterial => ({
    id: `mat_page_${suffix}_${item.key}` as MaterialId,
    courseId,
    sourceKind: "course_page_file",
    modulePath: item.folder,
    title: item.title,
    fileName: item.isFile ? new URL(item.url).pathname.split("/").at(-1)! : item.title,
    mimeType: item.isFile ? "application/pdf" : "application/vnd.hayzen.link",
    byteSize: 0,
    pageCount: 0,
    downloadState: "metadata",
    remoteOrgUnitId: page.key,
    remoteTopicId: item.key,
    remoteUrl: item.url,
    createdAt: observedAt,
    updatedAt: observedAt,
  }));
  return {
    course: points ? { ...course, coursework: points.coursework } : course,
    rows,
    materials,
    read: listed.length + materials.length > 0,
    hasPoints: points !== null,
  };
}
