import { createHash } from "node:crypto";
import {
  HayzenRpcError,
  type Assessment,
  type AssessmentId,
  type Connection,
  type Course,
  type CourseMaterial,
  type MaterialId,
  type Source,
  type SourceId,
  type SyncProgressEvent,
  type UniversityId,
} from "@hayzen/contracts";
import { parseDueAt, type IliasCourseSchedule, type IliasDriverConfig } from "@hayzen/core";
import {
  iliasContainerPath,
  iliasExercisePath,
  iliasMembershipsPath,
  isIliasSignedIn,
  isPastGermanSemester,
  parseIliasExercise,
  parseIliasFeedback,
  parseIliasMemberships,
  parseIliasPage,
  type IliasAssignment,
  type IliasContainerType,
  type IliasFile,
} from "@hayzen/core/ilias";
import type { BrightspaceBridge, ProposeChangeInput, SemesterStore } from "../interfaces.js";
import { guessMimeType } from "../materials/service.js";
import { dueDisplay } from "./canvas-sync.js";
import { readCoursePage } from "./course-page-sync.js";
import { syncCoursePoints, withEarlierPoints } from "./course-points-sync.js";
import { sdpCoursePrefix, syncSdp, type SdpResult } from "./sdp-sync.js";

const MAX_PAGES = 200;
const MAX_DEPTH = 6;
const SPACING_MS = 150;
const STREAM_RE = /\.(mp4|m4v|mov|mkv|avi|webm|wav|mp3|m4a)$/i;
/** Hayzen downloads files up to 20 MB. Larger ones, often slides with videos, open in the browser. */
const MAX_FILE_MB = 20;
const SKIPPED_RE = /\.(zip|tar|gz|7z|rar|exe|dmg|iso)$/i;

/** Lists current courses, exercise deadlines and files. Files download later, and only PDFs without being asked. */
export async function syncIliasLms(deps: {
  readonly config: IliasDriverConfig;
  readonly universityId: UniversityId;
  readonly bridge: BrightspaceBridge;
  readonly store: SemesterStore;
  readonly signal?: AbortSignal | undefined;
  readonly emit: (event: SyncProgressEvent) => void;
}) {
  const { config, universityId, bridge, store, signal, emit } = deps;
  const now = new Date();
  const syncedAt = now.toISOString();
  const check = () => {
    if (signal?.aborted) throw new HayzenRpcError("Unavailable", "ILIAS sync cancelled.");
  };
  let pages = 0;
  async function readPage(path: string): Promise<string | null> {
    check();
    if (pages++ > 0) await new Promise((resolve) => setTimeout(resolve, SPACING_MS));
    const res = await bridge.fetchJson(universityId, path, signal);
    check();
    const html = res.status === 200 && typeof res.data === "string" ? res.data : null;
    if (res.redirectedToSso || res.status === 401 || (html !== null && !isIliasSignedIn(html)))
      throw new HayzenRpcError("Unauthorized", "Your ILIAS session expired. Please sign in again.");
    return html;
  }

  const overview = await readPage(iliasMembershipsPath);
  if (overview === null)
    throw new HayzenRpcError(
      "Unavailable",
      "ILIAS did not return your courses. Previous data was kept.",
    );
  const courses = parseIliasMemberships(overview, { ...config, universityId }, now);
  // Only groups the student belongs to are opened; a course page can list every tutorial.
  const seen = new Set(courses.flatMap((c) => c.roots.map((r) => r.refId)));
  const materials = new Map<string, CourseMaterial>();
  const rows = new Map<string, { assessment: Assessment; source: Source }>();
  let unread = 0;
  const readOrCount = async (path: string) => {
    const html = pages < MAX_PAGES ? await readPage(path) : null;
    if (html === null) unread += 1;
    return html;
  };

  for (const [index, { course, roots }] of courses.entries()) {
    const queue: Array<{ type: IliasContainerType; refId: string; trail: string[] }> = roots.map(
      ({ type, refId, title }) => ({ type, refId, trail: type === "crs" ? [] : [title] }),
    );
    for (let next = queue.shift(); next; next = queue.shift()) {
      emit({
        platform: "brightspace",
        phase: "fetching",
        message: `Reading ${next.trail.at(-1) ?? course.name} (${course.code})…`,
        done: index,
        total: courses.length,
      });
      const html = await readOrCount(iliasContainerPath(next.type, next.refId));
      if (html === null) continue;
      const page = parseIliasPage(html, config, now);
      for (const file of page.files) {
        const material = toMaterial(file, course, next, config, universityId, syncedAt);
        if (material && !materials.has(material.id)) materials.set(material.id, material);
      }
      for (const { refId, title } of page.exercises) {
        if (seen.has(refId)) continue;
        seen.add(refId);
        const exercise = await readOrCount(iliasExercisePath(refId));
        if (exercise === null) continue;
        for (const item of parseIliasExercise(exercise, config, now)) {
          const row = toAssessment(item, course, { refId, title }, config, universityId, syncedAt);
          rows.set(row.assessment.id, row);
          // A correction can only follow a hand-in, on paper too, so open sheets are skipped.
          const isOver = item.dueAt !== undefined && Date.parse(item.dueAt) < now.getTime();
          if (!item.pagePath || (!item.submittedAt && !isOver)) continue;
          const sheet = await readOrCount(item.pagePath);
          if (sheet === null) continue;
          const parent = { refId, trail: [...next.trail, title, item.title] };
          for (const { fileName, path } of parseIliasFeedback(sheet, config, item.id)) {
            // ILIAS gives returned files no number of their own.
            const hash = createHash("sha256").update(fileName).digest("hex").slice(0, 16);
            const file = {
              key: `feedback_${item.id}_${hash}`,
              title: fileName.replace(/\.[a-z0-9]{1,8}$/i, "") || fileName,
              fileName,
              path,
            };
            const material = toMaterial(file, course, parent, config, universityId, syncedAt);
            if (material) materials.set(material.id, material);
          }
        }
      }
      for (const { type, refId, title } of page.containers) {
        if (type === "grp" || seen.has(refId)) continue;
        seen.add(refId);
        if (next.trail.length >= MAX_DEPTH) unread += 1;
        else queue.push({ type, refId, trail: [...next.trail, title] });
      }
    }
  }

  for (const schedule of config.courseSchedules ?? []) {
    const course = courses.find((c) => c.roots[0]?.refId === schedule.courseRefId)?.course;
    if (!course || isPastGermanSemester(schedule.term, config.timeZone, now)) continue;
    for (const row of scheduleRows(schedule, course, config, universityId, syncedAt))
      rows.set(row.assessment.id, row);
  }

  const pageCourses: Course[] = [];
  const pagesWithoutPoints = new Set<string>();
  const saved = await store.getSemester();
  const pointsConnection = saved.connections.find(
    (c) => c.provider === "course_points" && c.universityId === universityId,
  );
  // A site with its own sign-in is contacted only after the student signed in to it once.
  const isOn = (c: Connection | undefined) =>
    c?.lastSuccessAt !== undefined && c.state !== "disconnected";
  const pointsOn = isOn(pointsConnection);
  const unreadPages: string[] = [];
  for (const page of config.coursePages ?? []) {
    if (isPastGermanSemester(page.term, config.timeZone, now)) continue;
    check();
    emit({
      platform: "brightspace",
      phase: "fetching",
      message: `Reading the course page of ${page.name}…`,
      done: courses.length,
      total: courses.length,
    });
    const result = await readCoursePage(
      page,
      universityId,
      config.timeZone,
      syncedAt,
      signal,
      pointsOn
        ? (site) =>
            syncCoursePoints({
              site,
              universityId,
              bridge,
              store,
              previous: pointsConnection,
              signal,
            })
        : undefined,
    );
    check();
    if (!result.hasPoints) pagesWithoutPoints.add(result.course.id);
    // The course stays listed when its page is down, so nothing already saved is archived.
    pageCourses.push(result.course);
    if (!result.read) unreadPages.push(page.name);
    for (const material of result.materials) materials.set(material.id, material);
    for (const row of result.rows) rows.set(row.assessment.id, row);
  }

  let sdp: SdpResult | null = null;
  const sdpConnection = saved.connections.find(
    (c) => c.provider === "sdp_portal" && c.universityId === universityId,
  );
  if (config.sdp && isOn(sdpConnection)) {
    check();
    emit({
      platform: "brightspace",
      phase: "fetching",
      message: "Reading System Design Projekt…",
      done: courses.length,
      total: courses.length,
    });
    sdp = await syncSdp({
      site: config.sdp,
      universityId,
      timeZone: config.timeZone,
      bridge,
      store,
      previous: sdpConnection,
      signal,
    });
    check();
  }
  // Between semesters the website still shows the last one.
  if (sdp && isPastGermanSemester(sdp.course.term, config.timeZone, now)) sdp = null;
  if (sdp) {
    pageCourses.push(sdp.course);
    for (const material of sdp.materials) materials.set(material.id, material);
    for (const row of sdp.rows) rows.set(row.assessment.id, row);
  } else {
    // Listed without being read, so nothing already saved is archived before its semester is over.
    pageCourses.push(
      ...saved.courses.filter(
        (c) =>
          c.id.startsWith(sdpCoursePrefix(universityId)) &&
          !isPastGermanSemester(c.term, config.timeZone, now),
      ),
    );
  }

  const previous = await store.getSemester();
  const old = new Map(
    previous.origin === "real" ? previous.assessments.map((a) => [a.id as string, a]) : [],
  );
  const proposedChanges: ProposeChangeInput[] = [];
  const assessments = [...rows.values()].map(({ assessment: read, source }): Assessment => {
    const prior = old.get(read.id);
    const assessment =
      prior && pagesWithoutPoints.has(read.courseId) ? withEarlierPoints(read, prior) : read;
    const { due } = assessment;
    // The page of an exam may give only its date.
    if (!prior || !due || (prior.due?.instant ?? prior.due?.date) === (due.instant ?? due.date))
      return assessment;
    proposedChanges.push({
      courseId: prior.courseId,
      entityType: "assessment",
      entityId: prior.id,
      entityTitle: prior.title,
      field: "due",
      oldValue: prior.due ?? null,
      newValue: assessment.due,
      oldDisplay: dueDisplay(prior.due),
      newDisplay: dueDisplay(assessment.due),
      reason: `${source.kind === "course_page" ? "The course page" : "ILIAS"} published a new due date.`,
      proposedBy: "ilias_sync",
      sourceIds: [source.id],
    });
    const { due: _freshDue, ...unchanged } = assessment;
    return { ...unchanged, ...(prior.due ? { due: prior.due } : {}) };
  });

  check();
  const result = await store.applyBrightspaceSync({
    universityId,
    lmsDriver: "ilias_lms",
    courses: [...courses.map((c) => c.course), ...pageCourses],
    assessments,
    sources: [...rows.values()].map((r) => r.source),
    materials: [...materials.values()],
    ...(sdp ? { sdpMeetings: sdp.meetings } : {}),
    proposedChanges,
    syncedAt,
  });
  const missing = [
    ...(unread > 0 ? [`${unread} ILIAS ${unread === 1 ? "page" : "pages"}`] : []),
    ...unreadPages.map((name) => `The course page of ${name}`),
  ];
  if (missing.length > 0)
    await store.saveConnection({
      ...(await store.getConnection()),
      notice: `${missing.join(" and ")} could not be read, so some files or deadlines may be missing.`,
    });
  return result;
}

function toAssessment(
  item: IliasAssignment,
  course: Course,
  exercise: { readonly refId: string; readonly title: string },
  config: IliasDriverConfig,
  universityId: UniversityId,
  observedAt: string,
): { assessment: Assessment; source: Source } {
  const suffix = `${universityId}_${item.id}`;
  const sourceId = `src_ilias_exercise_${suffix}` as SourceId;
  // Links to a single assignment depend on the ILIAS version, so this opens the exercise.
  const url = `${config.origin}/goto.php/exc/${exercise.refId}`;
  const due = item.dueAt ? parseDueAt(item.dueAt, config.timeZone) : undefined;
  return {
    assessment: {
      id: `asmt_ilias_${suffix}` as AssessmentId,
      courseId: course.id,
      title: item.title,
      kind: "Assignment",
      ...(due ? { due } : {}),
      // No upload proves nothing: sheets can also be handed in on paper or by a partner. The student can mark those.
      submissionTracked: item.submittedAt !== undefined,
      ...(item.submittedAt ? { submittedAt: item.submittedAt } : {}),
      state: item.submittedAt ? "submitted" : "upcoming",
      url,
      weight: null,
      score: null,
      sourceIds: [sourceId],
    },
    source: {
      id: sourceId,
      courseId: course.id,
      kind: "ilias_exercise",
      title: item.title,
      quote: item.dueAt ? `Due: ${item.dueAt}` : "",
      url,
      location: `ILIAS · ${course.code} · ${exercise.title}`.slice(0, 300),
      observedAt,
      authority: "official",
    },
  };
}

function scheduleRows(
  schedule: IliasCourseSchedule,
  course: Course,
  config: IliasDriverConfig,
  universityId: UniversityId,
  observedAt: string,
): Array<{ assessment: Assessment; source: Source }> {
  const fileUrl = (refId: string) => `${config.origin}/goto.php/file/${refId}`;
  return schedule.items.map((item) => {
    const suffix = `${universityId}_${schedule.key}_${item.key}`;
    const sourceId = `src_ilias_schedule_${suffix}` as SourceId;
    const due = parseDueAt(item.due, config.timeZone);
    const availableFrom = parseDueAt(item.availableFrom, config.timeZone);
    return {
      assessment: {
        id: `asmt_ilias_${suffix}` as AssessmentId,
        courseId: course.id,
        title: item.title,
        kind: item.kind,
        ...(due ? { due } : {}),
        ...(availableFrom ? { availableFrom } : {}),
        submissionTracked: false,
        state: "upcoming",
        url: fileUrl(item.fileRefId ?? schedule.documentRefId),
        weight: null,
        score: null,
        sourceIds: [sourceId],
      },
      source: {
        id: sourceId,
        courseId: course.id,
        kind: "ilias_exercise",
        title: item.title,
        quote: item.quote,
        url: fileUrl(schedule.documentRefId),
        location: `ILIAS · ${course.code} · course information ${schedule.term}`,
        observedAt,
        authority: "official",
      },
    };
  });
}

function toMaterial(
  file: IliasFile,
  course: Course,
  parent: { readonly refId: string; readonly trail: readonly string[] },
  config: IliasDriverConfig,
  universityId: UniversityId,
  observedAt: string,
): CourseMaterial | null {
  if (SKIPPED_RE.test(file.fileName)) return null;
  const stream = STREAM_RE.test(file.fileName) || (file.sizeMb ?? 0) > MAX_FILE_MB;
  return {
    id: `mat_ilias_${universityId}_${file.key}` as MaterialId,
    courseId: course.id,
    sourceKind: "ilias_file",
    modulePath: parent.trail.join(" / "),
    title: file.title,
    fileName: file.fileName.replace(/[\\/\p{Cc}]+/gu, "_").slice(0, 300),
    mimeType: stream ? "application/vnd.hayzen.link" : guessMimeType(file.fileName),
    byteSize: 0,
    pageCount: 0,
    downloadState: "metadata",
    remoteOrgUnitId: parent.refId,
    remoteTopicId: file.key,
    remoteUrl: config.origin + file.path,
    ...(file.modifiedAt ? { remoteModifiedAt: file.modifiedAt } : {}),
    createdAt: observedAt,
    updatedAt: file.modifiedAt ?? observedAt,
  };
}
