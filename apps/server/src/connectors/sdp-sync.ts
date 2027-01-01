import type {
  Assessment,
  AssessmentId,
  ClassMeeting,
  Connection,
  Course,
  CourseId,
  CourseMaterial,
  MaterialId,
  MeetingId,
  Source,
  SourceId,
  UniversityId,
  Weekday,
} from "@hayzen/contracts";
import { parseDueAt, transitionConnection } from "@hayzen/core";
import { isPastGermanSemester } from "@hayzen/core/ilias";
import {
  parseSdpMaterials,
  parseSdpTimeline,
  sdpEntryUrl,
  sdpFileUrl,
  sdpMaterialsPath,
  sdpTimelinePath,
  type SdpMaterial,
  type SdpSiteConfig,
  type SdpTimeline,
  type SdpWorkItem,
} from "@hayzen/core/sdp";
import type { BrightspaceBridge, SemesterStore } from "../interfaces.js";
import { guessMimeType } from "../materials/service.js";
import { fetchPublic } from "./course-page-sync.js";

export interface SdpResult {
  readonly course: Course;
  readonly rows: ReadonlyArray<{ assessment: Assessment; source: Source }>;
  readonly materials: readonly CourseMaterial[];
  readonly meetings: readonly ClassMeeting[];
}

/** Shares the ILIAS prefix so the course is archived together with the ILIAS courses of its semester. */
export const sdpCoursePrefix = (universityId: UniversityId) => `course_ilias_${universityId}_sdp_`;

const WEEKDAYS: readonly Weekday[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Reads one page's data. An empty body means that the site could not be reached. */
async function readSdpPage(
  site: SdpSiteConfig,
  path: string,
  universityId: UniversityId,
  bridge: BrightspaceBridge,
  signal?: AbortSignal,
): Promise<string> {
  const res = await bridge.fetchPortalPage?.(
    universityId,
    { entryUrl: sdpEntryUrl(site), expectedOrigin: site.origin, path },
    signal,
  );
  return res?.status === 200 ? res.html : "";
}

/** Reads the student's SDP pages and records the state of the connection. Null keeps what was saved. */
export async function syncSdp(deps: {
  readonly site: SdpSiteConfig;
  readonly universityId: UniversityId;
  readonly timeZone: string;
  readonly bridge: BrightspaceBridge;
  readonly store: SemesterStore;
  readonly previous: Connection | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<SdpResult | null> {
  const { site, universityId, timeZone, bridge, store, previous, signal } = deps;
  const now = new Date();
  const at = now.toISOString();
  const fail = async (kind: "needs_reauth" | "error", error: string) => {
    if (!signal?.aborted)
      await store.saveConnection(
        transitionConnection(previous, "sdp_portal", universityId, { kind, attemptAt: at, error })!,
      );
    return null;
  };
  const read = (path: string) => readSdpPage(site, path, universityId, bridge, signal);

  const answer = parseSdpTimeline(await read(sdpTimelinePath), timeZone, now);
  if (answer.kind === "signed_out")
    return fail("needs_reauth", `Sign in to ${site.name} to refresh your project.`);
  if (answer.kind === "unreadable")
    return fail("error", `${site.name} did not answer. Your saved project data was kept.`);
  const timeline = answer.kind === "ok" ? answer.timeline : null;
  // Between semesters the website still shows the last one.
  const isCurrent = timeline !== null && !isPastGermanSemester(timeline.term, timeZone, now);
  const materials = isCurrent ? parseSdpMaterials(await read(sdpMaterialsPath), site) : [];
  if (signal?.aborted) return null;
  const connected = transitionConnection(previous, "sdp_portal", universityId, {
    kind: "connected",
    syncedAt: at,
    courseCount: isCurrent ? 1 : 0,
  })!;
  const notice = !timeline
    ? `${site.name} does not list you as a participant this semester.`
    : !isCurrent
      ? `${site.name} still shows ${timeline.term}.`
      : materials === null
        ? "The materials could not be read, so new files may be missing."
        : null;
  await store.saveConnection(notice ? { ...connected, notice } : connected);
  return isCurrent ? toResult(timeline, materials ?? [], site, universityId, timeZone, at) : null;
}

function toResult(
  timeline: SdpTimeline,
  materials: readonly SdpMaterial[],
  site: SdpSiteConfig,
  universityId: UniversityId,
  timeZone: string,
  observedAt: string,
): SdpResult {
  const termKey = timeline.term.replace(/\W+/g, "_").toLowerCase();
  const courseId = `${sdpCoursePrefix(universityId)}${termKey}` as CourseId;
  const course: Course = {
    id: courseId,
    universityId,
    code: "SDP",
    name: "System Design Projekt",
    color: "ochre",
    term: timeline.term,
    lmsUrl: `${site.origin}/timeline`,
  };
  return {
    course,
    rows: timeline.work.map((item) =>
      toRow(item, courseId, site, universityId, timeZone, observedAt),
    ),
    materials: materials.map((item): CourseMaterial => ({
      id: `mat_sdp_${universityId}_${item.id}` as MaterialId,
      courseId,
      sourceKind: "sdp_file",
      modulePath: item.folder,
      title: item.title,
      fileName: item.fileName,
      mimeType: item.isFile ? guessMimeType(item.fileName) : "application/vnd.hayzen.link",
      byteSize: 0,
      pageCount: 0,
      downloadState: "metadata",
      remoteOrgUnitId: "sdp",
      remoteTopicId: item.id,
      remoteUrl: item.url,
      ...(item.modifiedAt ? { remoteModifiedAt: item.modifiedAt } : {}),
      createdAt: observedAt,
      updatedAt: item.modifiedAt ?? observedAt,
    })),
    // A finished run would stay in the weekly timetable of the course.
    meetings: timeline.sessions
      .filter((session) => session.lastDate >= observedAt.slice(0, 10))
      .map((session) => ({
        id: `mtg_sdp_${universityId}_${session.id}` as MeetingId,
        courseId,
        courseCode: course.code,
        section: "Betreuung",
        kind: "OfficeHours",
        day: WEEKDAYS[new Date(`${session.firstDate}T00:00:00Z`).getUTCDay()]!,
        startTime: session.startTime,
        endTime: session.endTime,
        ...(session.location ? { location: session.location } : {}),
        startDate: session.firstDate,
        endDate: session.lastDate,
      })),
  };
}

const STATES: Readonly<Record<SdpWorkItem["state"], Pick<Assessment, "state" | "displayedGrade">>> =
  {
    upcoming: { state: "upcoming" },
    submitted: { state: "submitted" },
    excused: { state: "excused" },
    passed: { state: "graded", displayedGrade: "Passed" },
    failed: { state: "graded", displayedGrade: "Not passed" },
  };

function toRow(
  item: SdpWorkItem,
  courseId: CourseId,
  site: SdpSiteConfig,
  universityId: UniversityId,
  timeZone: string,
  observedAt: string,
): { assessment: Assessment; source: Source } {
  const suffix = `${universityId}_sdp_${item.id}`;
  const sourceId = `src_course_page_${suffix}` as SourceId;
  const due = parseDueAt(item.due, timeZone);
  const url = site.origin + item.page;
  return {
    assessment: {
      id: `asmt_ilias_${suffix}` as AssessmentId,
      courseId,
      title: item.title,
      kind: item.kind,
      ...(due ? { due } : {}),
      submissionTracked: item.tracked,
      ...(item.submittedAt ? { submittedAt: item.submittedAt } : {}),
      ...STATES[item.state],
      url,
      weight: null,
      score: null,
      sourceIds: [sourceId],
    },
    source: {
      id: sourceId,
      courseId,
      kind: "course_page",
      title: item.title,
      quote: item.quote,
      url,
      location: `${site.name} · SDP`,
      observedAt,
      authority: "official",
    },
  };
}

/** Downloads one file from the materials page through a link the page issues for the signed-in student. */
export async function fetchSdpFile(
  entryId: string,
  site: SdpSiteConfig,
  universityId: UniversityId,
  bridge: BrightspaceBridge,
  maxBytes: number,
  signal?: AbortSignal,
) {
  const body = await readSdpPage(site, sdpMaterialsPath, universityId, bridge, signal);
  const file = body ? sdpFileUrl(body, entryId, site) : null;
  if (file?.kind === "ok")
    return { ...(await fetchPublic(file.url, maxBytes, signal)), redirectedToSso: false };
  return {
    status: body && !file ? 404 : 0,
    bytes: Buffer.alloc(0),
    contentType: "",
    redirectedToSso: file?.kind === "signed_out",
  };
}
