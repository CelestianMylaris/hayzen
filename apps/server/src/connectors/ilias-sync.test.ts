import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  getUniversity,
  resolveEffectiveAssessmentState,
  type IliasDriverConfig,
} from "@hayzen/core";
import {
  iliasExercisePath,
  iliasMembershipsPath,
  isIliasFilePath,
  isIliasPagePath,
} from "@hayzen/core/ilias";
import { coursePointsSignInUrl, coursePointsSite } from "@hayzen/core/course-points";
import { sdpMaterialsPath, sdpSite, sdpTimelinePath } from "@hayzen/core/sdp";
import { createBrightspaceService } from "../brightspace/sync.js";
import type { BrightspaceBridge } from "../interfaces.js";
import { downloadBrightspaceMaterial, prefetchBrightspacePdfs } from "../materials/service.js";
import { createSqliteSemesterStore } from "../store/sqlite-store.js";
import { HAYZEN_TOOLS } from "../tools/registry.js";
import { cleanupTempDirs, makeTempDir } from "../test-support.js";

const pageUrl = "https://proglang.github.io/teaching/26ws/eidp.html";
const exam = "<p>Die Klausur findet am 15.02.2027 am Computer statt.</p>";
const publicFiles = new Map<string, string>();
beforeEach(() => {
  // The pages below are from winter semester 2026/27, and finished semesters are left out.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T10:00:00Z") });
  publicFiles.clear();
  publicFiles.set(pageUrl, exam);
  vi.stubGlobal("fetch", async (url: string) => {
    const body = publicFiles.get(url);
    return new Response(body ?? "", { status: body === undefined ? 404 : 200 });
  });
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await cleanupTempDirs();
});

const id = "freiburg";
const origin = getUniversity(id).lms!.origin;
const link = (type: string, ref: number, title: string) =>
  `<h4 class="il-item-title"><a href="${origin}/goto.php/${type}/${ref}">${title}</a></h4>`;
const row = (ref: number, title: string, href: string, props: string[] = []) =>
  `<li id="item_row__other-${ref}" class="ilCLI ilObjListRow"><h3 class="il_ContainerItemTitle"><a href="${href}">${title}</a></h3>
   ${props.map((p) => `<span class="il_ItemProperty">${p}</span>`).join("")}</li>`;
const file = (ref: number, title: string, ext: string, date: string) =>
  row(ref, title, `ilias.php?baseClass=ilrepositorygui&cmd=sendfile&ref_id=${ref}`, [ext, date]);

const sheet = (due: string, handedIn: string) =>
  `<li class="il-std-item-container"><h4 class="il-item-title"><a href="ilias.php?ass_id=5">1. Blatt</a></h4>
   <span class="il-item-property-name">Abgabetermin</span><span class="il-item-property-value">${due}</span>
   <span class="il-item-property-name">Datum der letzten Abgabe</span><span class="il-item-property-value">${handedIn}</span></li>`;

function setup() {
  const pages: Record<string, string> = {
    [iliasMembershipsPath]: `<div id="block_dash_mem_0"><h3>Algebra</h3>${link("grp", 11, "Gruppe 1")}
      <h3>Fakultät</h3>${link("crs", 1, "Algebra")}</div>`,
    "/goto.php/crs/1":
      row(2, "Folien", `${origin}/goto.php/fold/2`) +
      row(11, "Gruppe 1", `${origin}/goto.php/grp/11`) +
      row(12, "Gruppe 2", `${origin}/goto.php/grp/12`) +
      file(20, "Skript", "pdf", "1. Dez. 2026, 10:00") +
      row(24, "Folien mit Video", `${origin}/goto.php/file/24`, ["pdf", "128.73 MB"]),
    // A folder that links back to itself must not loop.
    "/goto.php/fold/2":
      row(2, "Folien", `${origin}/goto.php/fold/2`) + file(21, "Aufnahme", "mp4", ""),
    "/goto.php/grp/11":
      row(30, "Abgaben", `${origin}/goto.php/exc/30`) +
      file(22, "Notizen", "txt", "") +
      file(23, "Archiv", "zip", ""),
    [iliasExercisePath("30")]: sheet("13. Jan. 2027, 15:10", "Bisher keine Abgabe"),
  };
  const state = { signedIn: true, fileType: "text/plain" };
  const requests: string[] = [];
  const bridge: BrightspaceBridge = {
    openSignInWindow: vi.fn(async () => {}),
    checkSession: async () => true,
    clearSession: async () => {},
    fetchJson: async (_, path) => {
      expect(isIliasPagePath(path)).toBe(true);
      requests.push(path);
      const body = pages[path];
      return {
        status: body === undefined ? 404 : 200,
        isJson: false,
        redirectedToSso: false,
        data:
          body === undefined
            ? null
            : body + (state.signedIn ? '<a href="ilias.php?x=1&cmd=doLogout">' : ""),
      };
    },
    fetchBinary: async (_, path) => {
      expect(isIliasFilePath(path)).toBe(true);
      requests.push(path);
      return {
        status: 200,
        bytes: Buffer.from("Gruppen und Ringe"),
        contentType: state.fileType,
        redirectedToSso: false,
      };
    },
  };
  const dataDir = makeTempDir();
  const store = createSqliteSemesterStore({ dataDir });
  return { pages, state, requests, bridge, dataDir, store };
}

it("syncs courses with files from folders and the student's own group", async () => {
  const { pages, state, requests, bridge, store } = setup();
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    await svc.syncNow(id);
    expect((await store.getSemester()).courses.map((c) => c.code)).toEqual(["Algebra", "EidP"]);
    const materials = await store.listMaterials();
    expect(
      materials
        .map((m) => [m.fileName, m.modulePath, m.mimeType])
        .sort((a, b) => (a[0]! < b[0]! ? -1 : 1)),
    ).toEqual([
      ["Aufnahme.mp4", "Folien", "application/vnd.hayzen.link"],
      ["Folien mit Video.pdf", "", "application/vnd.hayzen.link"],
      ["Notizen.txt", "Gruppe 1", "text/plain"],
      ["Skript.pdf", "", "application/pdf"],
    ]);
    expect(requests).toEqual([
      iliasMembershipsPath,
      "/goto.php/crs/1",
      "/goto.php/grp/11",
      iliasExercisePath("30"),
      "/goto.php/fold/2",
    ]);
    expect((await store.getConnection()).notice).toBeUndefined();

    delete pages["/goto.php/fold/2"];
    await svc.syncNow(id);
    expect(await store.getConnection()).toMatchObject({
      state: "connected",
      notice: "1 ILIAS page could not be read, so some files or deadlines may be missing.",
    });

    state.signedIn = false;
    await expect(svc.syncNow(id)).rejects.toMatchObject({ code: "Unauthorized" });
    expect((await store.getConnection()).state).toBe("needs_reauth");
    expect((await store.getSemester()).courses).toHaveLength(2);
    expect(await store.listMaterials()).toHaveLength(4);
  } finally {
    await store.close();
  }
});

it("imports deadlines, keeps a manual hand-in, and asks before moving a deadline", async () => {
  const { pages, bridge, store } = setup();
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    const read = async () =>
      (await store.getSemester()).assessments.find((a) => a.kind === "Assignment")!;
    await svc.syncNow(id);
    const first = await read();
    expect(first).toMatchObject({
      title: "1. Blatt",
      state: "upcoming",
      due: { instant: "2027-01-13T14:10:00.000Z" },
      url: `${origin}/goto.php/exc/30`,
    });

    await store.updateAssessment({ id: first.id, state: "submitted" });
    pages[iliasExercisePath("30")] = sheet("14. Jan. 2027, 15:10", "Bisher keine Abgabe");
    expect((await svc.syncNow(id)).changesProposed).toBe(1);
    expect(await read()).toMatchObject({ state: "submitted", due: first.due });
    expect((await store.getSemester()).changes[0]).toMatchObject({ proposedBy: "ilias_sync" });

    pages[iliasExercisePath("30")] = sheet("14. Jan. 2027, 15:10", "2. Dez. 2026, 10:00");
    await svc.syncNow(id);
    expect(await read()).toMatchObject({
      state: "submitted",
      submittedAt: "2026-12-02T09:00:00.000Z",
      submissionTracked: true,
    });

    // The student deleted the upload.
    pages[iliasExercisePath("30")] = sheet("14. Jan. 2027, 15:10", "Bisher keine Abgabe");
    await svc.syncNow(id);
    expect(await read()).toMatchObject({ state: "upcoming", submissionTracked: false });
    expect((await read()).submittedAt).toBeUndefined();
  } finally {
    await store.close();
  }
});

it("archives a finished semester once ILIAS lists only the next one", async () => {
  vi.setSystemTime(new Date("2027-04-10T10:00:00Z"));
  const { pages, bridge, store } = setup();
  const list = (...titles: string[]) =>
    `<div id="block_dash_mem_0"><h3>Fakultät</h3>${titles.map((t, i) => link("crs", 90 + i, t)).join("")}</div>`;
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    pages[iliasMembershipsPath] = list("Algebra | WiSe 2026/27", "Analysis | SoSe 2027");
    await svc.syncNow(id);
    expect((await store.getSemester()).courses).toHaveLength(3);
    vi.setSystemTime(new Date("2027-05-10T10:00:00Z"));
    await svc.syncNow(id);
    const semester = await store.getSemester();
    expect(semester.courses.map((c) => c.code)).toEqual(["Analysis"]);
    expect(semester.termLabel).toBe("SoSe 2027");
  } finally {
    await store.close();
  }
});

it("downloads a file, notices a new version, and rejects an error page", async () => {
  const { pages, state, requests, bridge, dataDir, store } = setup();
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    await svc.syncNow(id);
    const find = async (name: string) =>
      (await store.listMaterials()).find((m) => m.fileName === name)!;
    const notes = await find("Notizen.txt");
    const saved = await downloadBrightspaceMaterial(dataDir, store, bridge, id, notes.id);
    expect(saved).toMatchObject({ downloadState: "indexed", byteSize: 17 });
    expect(requests.at(-1)).toBe("/goto.php/file/22/download");

    await svc.syncNow(id);
    expect((await find("Notizen.txt")).downloadState).toBe("indexed");
    pages["/goto.php/grp/11"] = file(22, "Notizen", "txt", "2. Dez. 2026, 10:00");
    await svc.syncNow(id);
    expect((await find("Notizen.txt")).downloadState).toBe("metadata");

    state.fileType = "text/html; charset=utf-8";
    await prefetchBrightspacePdfs(dataDir, store, bridge, id);
    expect(await find("Skript.pdf")).toMatchObject({
      downloadState: "error",
      error: "ILIAS returned a page instead of this file.",
    });
  } finally {
    await store.close();
  }
});

it("adds the corrected sheets of finished assignments and downloads them", async () => {
  const { pages, requests, bridge, dataDir, store } = setup();
  const base = "/ilias.php?baseClass=ilexercisehandlergui&cmdNode=a1:b2&cmdClass=";
  const page = (n: number) => `${base}ilAssignmentPresentationGUI&ref_id=30&mode=all&ass_id=${n}`;
  const correction = (n: number, name: string) =>
    `${base}ilexsubmissiongui&cmd=downloadFeedbackFile&ref_id=30&ass_id=${n}&mode=all&file=${name}`;
  const item = (n: number, due: string, handedIn: string) =>
    sheet(due, handedIn).replace("ilias.php?ass_id=5", page(n).slice(1)).replace("1.", `${n}.`);
  const none = "Bisher keine Abgabe";
  pages[iliasExercisePath("30")] =
    item(1, "4. Nov. 2020, 15:10", "3. Nov. 2020, 10:00") +
    item(2, "11. Nov. 2020, 15:10", none) +
    item(3, "13. Jan. 2099, 15:10", none);
  const download = (path: string) => `<a href="${path.slice(1)}">Download</a>`;
  pages[page(1)] =
    download(correction(1, "Blatt.txt")) + download(correction(1, "Blatt+Korrektur.txt"));
  pages[page(2)] = download(correction(2, "Blatt.txt"));
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    await svc.syncNow(id);
    const read = async () =>
      (await store.listMaterials()).filter((m) => m.modulePath.startsWith("Gruppe 1 / Abgaben"));
    expect((await read()).map((m) => `${m.modulePath} / ${m.fileName}`).sort()).toEqual([
      "Gruppe 1 / Abgaben / 1. Blatt / Blatt Korrektur.txt",
      "Gruppe 1 / Abgaben / 1. Blatt / Blatt.txt",
      "Gruppe 1 / Abgaben / 2. Blatt / Blatt.txt",
    ]);
    expect(requests).toContain(page(2));
    expect(requests).not.toContain(page(3));

    const corrected = (await read()).find((m) => m.fileName === "Blatt Korrektur.txt")!;
    const saved = await downloadBrightspaceMaterial(dataDir, store, bridge, id, corrected.id);
    expect(saved.downloadState).toBe("indexed");
    expect(requests.at(-1)).toBe(correction(1, "Blatt+Korrektur.txt"));
    await svc.syncNow(id);
    expect((await read()).find((m) => m.id === corrected.id)!.downloadState).toBe("indexed");
    expect(await read()).toHaveLength(3);
  } finally {
    await store.close();
  }
});

it("adds dates from a course's own schedule, for its members and that semester only", async () => {
  const { pages, bridge, store } = setup();
  const [schedule] = (getUniversity(id).lms as IliasDriverConfig).courseSchedules!;
  const read = async () =>
    (await store.getSemester()).assessments.filter((a) => a.id.includes(schedule!.key));
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    await svc.syncNow(id);
    expect(await read()).toEqual([]);

    pages[iliasMembershipsPath] =
      `<div id="block_dash_mem_0"><h3>Fakultät</h3>${link("crs", Number(schedule!.courseRefId), "Physik")}</div>`;
    pages[`/goto.php/crs/${schedule!.courseRefId}`] = "";
    await svc.syncNow(id);
    const items = await read();
    expect(items).toHaveLength(schedule!.items.length);
    // Every date in the manifest is a real one.
    expect(items.every((a) => a.due && a.submissionTracked === false)).toBe(true);
    const sheet = items.find((a) => a.title === "Aufgabenblatt 01")!;
    expect(resolveEffectiveAssessmentState(sheet, new Date())).toBe("upcoming");
    expect(items.find((a) => a.id.endsWith("_probeklausur"))).toMatchObject({
      due: { instant: "2027-01-21T17:00:00.000Z" },
    });

    await store.updateAssessment({ id: sheet.id, state: "submitted" });
    await svc.syncNow(id);
    expect((await read()).find((a) => a.id === sheet.id)!.state).toBe("submitted");

    vi.setSystemTime(new Date("2027-10-20T10:00:00Z"));
    await svc.syncNow(id);
    expect((await store.getSemester()).courses.map((c) => c.code)).toContain("Physik");
    const observed = (await store.getSemester()).sources.filter((s) =>
      s.id.includes(schedule!.key),
    );
    expect(observed.every((s) => s.observedAt < "2027-10")).toBe(true);
  } finally {
    await store.close();
  }
});

it("adds a course from its public page and keeps it when the page is down", async () => {
  const { bridge, dataDir, store } = setup();
  const sheetPage = (due: string, examDay: string) =>
    `<table><tr><th>Datum</th><th>Abgabe</th><th>Übungsblatt</th></tr><tr><td>Mi 23.12.26</td>
     <td>${due} über <a href="https://git.example/course">Git</a></td><td><a href="eidp/sheets/sheet10.pdf">Blatt10</a></td></tr></table>
     <p>Die Klausur findet am ${examDay} am Computer statt.</p>`;
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge });
    const read = async () => {
      const { courses, assessments } = await store.getSemester();
      const course = courses.find((c) => c.code === "EidP")!;
      return new Map(assessments.filter((a) => a.courseId === course.id).map((a) => [a.title, a]));
    };
    publicFiles.set(pageUrl, sheetPage("Di 12.01.27 10:00", "15.02.2027"));
    await svc.syncNow(id);
    const first = await read();
    expect(first.get("Blatt10")).toMatchObject({
      due: { instant: "2027-01-12T09:00:00.000Z" },
      submissionTracked: false,
      url: "https://git.example/course",
    });
    expect(first.get("Klausur")).toMatchObject({
      kind: "Exam",
      due: { date: "2027-02-15", dateOnly: true },
    });

    await store.updateAssessment({ id: first.get("Blatt10")!.id, state: "submitted" });
    publicFiles.set(pageUrl, sheetPage("Di 12.01.27 10:00", "16.02.2027"));
    expect((await svc.syncNow(id)).changesProposed).toBe(1);
    expect((await store.getSemester()).changes[0]).toMatchObject({
      reason: "The course website published a new due date.",
    });
    expect((await read()).get("Blatt10")!.state).toBe("submitted");

    publicFiles.delete(pageUrl);
    await svc.syncNow(id);
    expect(await read()).toHaveProperty("size", 2);
    expect((await store.getConnection()).notice).toBe(
      "The course page of Einführung in die Programmierung could not be read, so some files or deadlines may be missing.",
    );

    const pdf = (await store.listMaterials()).find((m) => m.fileName === "sheet10.pdf")!;
    expect(await downloadBrightspaceMaterial(dataDir, store, null, id, pdf.id)).toMatchObject({
      downloadState: "error",
      error: "The course page returned HTTP 404 while downloading.",
    });
    await store.upsertMaterial({ ...pdf, remoteUrl: "https://example.org/private.pdf" });
    await expect(
      downloadBrightspaceMaterial(dataDir, store, null, id, pdf.id),
    ).rejects.toMatchObject({ code: "Invalid" });
  } finally {
    await store.close();
  }
});

it("adds points and attendance after signing in to the course site, and keeps them when signed out", async () => {
  const { bridge, store } = setup();
  const site = coursePointsSite(getUniversity(id))!;
  const exercise = (n: string, end: string, points: number | null, attended: boolean) => ({
    exercise_name: `exercise-${n}`,
    points,
    max_points: 20,
    tutorial_points: 6,
    tutorial_attended: attended,
    start: "2026-12-01T13:15:00+01:00",
    end,
  });
  const record = {
    exercises: [
      exercise("08", "2026-12-15T10:00:00+01:00", 17, true),
      exercise("09", "2026-12-22T10:00:00+01:00", null, false),
      exercise("10", "2027-01-12T10:00:00+01:00", null, false),
      exercise("11", "2027-01-19T10:00:00+01:00", null, false),
    ],
    tutorial: { points: 6, presentations: 2 },
    total: { points: 23, max_points: 52, exercise_points: 17 },
    studienleistung: { pass_points: 52 },
    pending_exercises: 1,
  };
  const success = ["08", "09", "10"].map((n) => ({ exercise: `exercise-${n}`, status: "success" }));
  const answers: Record<string, unknown> = {
    "/api/users/me": { preferred_username: "ab123", email: "private@example.org" },
    "/api/courses/2026WS-EidP/students/ab123/points": record,
    "/api/courses/2026WS-EidP/students/ab123/builds": { builds: success },
  };
  let signedIn = true;
  const portal = vi.fn<NonNullable<BrightspaceBridge["fetchPortalPage"]>>(async (_, opts) => {
    expect(opts.expectedOrigin).toBe(site.origin);
    expect(opts.method ?? "GET").toBe("GET");
    return {
      status: signedIn ? 200 : 403,
      html: JSON.stringify(signedIn ? answers[opts.path] : { message: "Forbidden" }),
      finalUrl: site.origin + opts.path,
      redirectedToSso: false,
    };
  });
  const row = (n: string, due: string) =>
    `<tr><td></td><td>${due}</td><td><a href="eidp/sheets/sheet${n}.pdf">Blatt${n}</a></td></tr>`;
  publicFiles.set(
    pageUrl,
    `<table><tr><th>Datum</th><th>Abgabe</th><th>Übungsblatt</th></tr>${row("08", "Di 15.12.26 10:00")}${row("09", "Di 22.12.26 10:00")}${row("10", "Di 12.01.27 10:00")}</table>`,
  );
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge: { ...bridge, fetchPortalPage: portal } });
    const read = async () => {
      const semester = await store.getSemester();
      const course = semester.courses.find((c) => c.code === "EidP")!;
      return {
        course,
        connection: semester.connections.find((c) => c.provider === "course_points"),
        sheets: Object.fromEntries(
          semester.assessments.filter((a) => a.courseId === course.id).map((a) => [a.title, a]),
        ),
      };
    };
    await svc.syncNow(id);
    expect(portal).not.toHaveBeenCalled();
    expect((await read()).course.coursework).toBeUndefined();

    // A sign-in that never succeeded does not turn the site on.
    signedIn = false;
    expect((await svc.connect(id, "course_points")).state).toBe("needs_reauth");
    portal.mockClear();
    await svc.syncNow(id);
    expect(portal).not.toHaveBeenCalled();
    signedIn = true;

    expect((await svc.connect(id, "course_points")).state).toBe("connected");
    await svc.syncNow(id);
    const first = await read();
    expect(first.course.coursework).toMatchObject({
      points: 23,
      passPoints: 52,
      courseMax: 104,
      presentations: 2,
      tutorials: [
        { sheet: 8, attended: true },
        { sheet: 9, attended: false },
      ],
    });
    expect(first.sheets.Blatt08).toMatchObject({
      state: "graded",
      score: 85,
      displayedGrade: "17 / 20",
      url: "https://git.proglang.de/2026WS-EidP/ab123/src/branch/main/exercise-08",
    });
    expect(first.sheets.Blatt09!.state).toBe("submitted");
    // Its check passed, but there is still time to hand in more.
    expect(first.sheets.Blatt10).toMatchObject({ state: "upcoming", submissionTracked: false });
    expect(first.sheets.Blatt11).toMatchObject({ due: { instant: "2027-01-19T09:00:00.000Z" } });
    expect(JSON.stringify(await store.getSemester())).not.toContain("private@example.org");
    // The AI tools answer without the account name.
    for (const [name, input] of [
      ["get_course", { courseId: first.course.id }],
      ["get_assessment", { assessmentId: first.sheets.Blatt08!.id }],
    ] as const) {
      const answer = JSON.stringify(
        await HAYZEN_TOOLS.find((tool) => tool.name === name)!.execute(input, store),
      );
      expect(answer).toContain("EidP");
      expect(answer).not.toContain("ab123");
    }

    signedIn = false;
    portal.mockClear();
    await svc.syncNow(id);
    expect(portal.mock.calls.map(([, o]) => o.entryUrl)).toEqual([
      `${site.origin}/api/users/me`,
      coursePointsSignInUrl(site),
    ]);
    const signedOut = await read();
    expect(signedOut.connection).toMatchObject({
      state: "needs_reauth",
      error: "Sign in to git.proglang.de to refresh your points.",
    });
    expect((await store.getConnection()).state).toBe("connected");
    expect(signedOut.course.coursework).toEqual(first.course.coursework);
    expect(signedOut.sheets.Blatt08).toMatchObject({
      state: "graded",
      score: 85,
      displayedGrade: "17 / 20",
      lmsReported: ["score"],
    });
    expect(signedOut.sheets.Blatt09!.state).toBe("submitted");

    // The tutor takes a grade back.
    signedIn = true;
    record.exercises[0]!.points = null;
    await svc.syncNow(id);
    expect((await read()).sheets.Blatt08).toMatchObject({ state: "submitted", score: null });
  } finally {
    await store.close();
  }
});

it("adds the System Design Projekt after signing in, and keeps it when signed out", async () => {
  const { pages, bridge, dataDir, store } = setup();
  const site = sdpSite(getUniversity(id))!;
  const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const pageData = (page: object) => {
    const flat: unknown[] = [];
    const add = (value: unknown): number => {
      const at = flat.push(null) - 1;
      flat[at] = Array.isArray(value)
        ? value.map(add)
        : typeof value === "object" && value !== null
          ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, add(v)]))
          : value;
      return at;
    };
    add(page);
    return JSON.stringify({ type: "data", nodes: [null, { type: "data", data: flat }] });
  };
  const profile = {
    semester_name: "Wintersemester 2026/27",
    full_name: "Private Person",
    robot_model: "NXT",
    report: null as boolean | null,
    groups_uploads: {} as Record<string, string>,
    appointments: [],
  };
  const item = { kind: "timeline", time: "22:00:00", location: "online" };
  const session = { ...item, kind: "betreuung", title: "Betreuung", location: "Keller" };
  const timelineItems = [
    { ...item, id: uuid(1), title: "Zwischenbericht", date: "2027-01-08", upload_path: "report" },
    { ...session, id: uuid(2), date: "2027-01-12", time: "16:00:00", end_time: "18:00:00" },
    { ...session, id: uuid(3), date: "2027-01-14", time: "16:00:00", end_time: "18:00:00" },
  ];
  const fileUrl = `${site.filesOrigin}/storage/v1/object/sign/materials/a.pdf?token=short-lived`;
  const answers: Record<string, () => object> = {
    [sdpTimelinePath]: () => ({
      session: { access_token: "secret-token" },
      timelineItems,
      my_current_profile: profile,
      competitionStart: null,
      excludedUploads: {},
      webpage_control: [],
    }),
    [sdpMaterialsPath]: () => ({
      sections: [{ id: "s", title: "Übungen" }],
      entries: [
        { id: uuid(4), section_id: "s", kind: "file", file_path: "a.pdf", file_name: "a.pdf" },
      ],
      signedUrls: { "a.pdf": fileUrl },
      my_current_profile: profile,
    }),
  };
  let signedIn = false;
  const portal = vi.fn<NonNullable<BrightspaceBridge["fetchPortalPage"]>>(async (_, opts) => {
    expect(opts.expectedOrigin).toBe(site.origin);
    expect(opts.method ?? "GET").toBe("GET");
    return {
      status: 200,
      html: signedIn
        ? pageData(answers[opts.path]!())
        : JSON.stringify({ type: "redirect", location: "/auth?next=%2Ftimeline" }),
      finalUrl: site.origin + opts.path,
      redirectedToSso: false,
    };
  });
  const desktop = { ...bridge, fetchPortalPage: portal };
  const read = async () => {
    const semester = await store.getSemester();
    const course = semester.courses.find((c) => c.code === "SDP");
    return {
      course,
      meetings: semester.meetings,
      report: semester.assessments.find((a) => a.title === "Zwischenbericht"),
      connection: semester.connections.find((c) => c.provider === "sdp_portal"),
    };
  };
  try {
    await store.updateSettings({ universityId: id });
    const svc = createBrightspaceService({ store, bridge: desktop });
    await svc.syncNow(id);
    expect(portal).not.toHaveBeenCalled();
    expect((await svc.connect(id, "sdp_portal")).state).toBe("needs_reauth");
    expect((await read()).course).toBeUndefined();

    signedIn = true;
    expect((await svc.connect(id, "sdp_portal")).state).toBe("connected");
    await svc.syncNow(id);
    const first = await read();
    expect(first.course).toMatchObject({ name: "System Design Projekt", term: "WiSe 2026/27" });
    expect(first.report).toMatchObject({
      due: { instant: "2027-01-08T21:00:00.000Z" },
      state: "upcoming",
      submissionTracked: true,
      url: `${site.origin}/group`,
    });
    expect(first.meetings.map((m) => [m.day, m.startDate, m.startTime, m.location])).toEqual([
      ["Tue", "2027-01-12", "16:00", "Keller"],
      ["Thu", "2027-01-14", "16:00", "Keller"],
    ]);
    const saved = JSON.stringify([await store.getSemester(), await store.listMaterials()]);
    expect(saved).not.toMatch(/secret-token|short-lived|Private Person/);

    publicFiles.set(fileUrl, "Ablaufdiagramm");
    const material = (await store.listMaterials()).find((m) => m.sourceKind === "sdp_file")!;
    const download = () => downloadBrightspaceMaterial(dataDir, store, desktop, id, material.id);
    signedIn = false;
    await expect(download()).rejects.toMatchObject({ code: "Unauthorized" });
    signedIn = true;
    expect(await download()).toMatchObject({ byteSize: "Ablaufdiagramm".length });

    // A timetable import leaves these sessions alone, and a cancelled one goes away.
    await store.applySisSync({
      universityId: id,
      meetings: [{ ...first.meetings[0]!, id: "mtg_other" as never }],
      exams: [],
      transcript: [],
      holds: [],
      sources: [],
      syncedAt: new Date().toISOString(),
    });
    expect((await read()).meetings).toHaveLength(3);
    timelineItems.pop();
    profile.groups_uploads.report = "ws/report/1_2027-01-02T09-00-00-000Z.pdf";
    await svc.syncNow(id);
    expect((await read()).meetings.map((m) => m.startDate)).toEqual(["2027-01-12", "2027-01-12"]);
    expect((await read()).report).toMatchObject({
      state: "submitted",
      submittedAt: "2027-01-02T09:00:00.000Z",
    });

    signedIn = false;
    await svc.syncNow(id);
    const signedOut = await read();
    expect(signedOut.connection).toMatchObject({
      state: "needs_reauth",
      error: "Sign in to sdp.uni-freiburg.de to refresh your project.",
    });
    expect((await store.getConnection()).state).toBe("connected");
    expect(signedOut.report?.state).toBe("submitted");
    expect(signedOut.meetings).toHaveLength(2);

    signedIn = true;
    profile.report = true;
    vi.setSystemTime(new Date("2027-01-20T10:00:00Z"));
    await svc.syncNow(id);
    expect((await read()).report).toMatchObject({
      state: "graded",
      displayedGrade: "Passed",
      score: null,
    });

    // The next semester: the website still shows the old one, and the finished course moves to the archive.
    vi.setSystemTime(new Date("2027-05-10T10:00:00Z"));
    pages[iliasMembershipsPath] =
      `<div id="block_dash_mem_0"><h3>Fakultät</h3>${link("crs", 1, "Algebra 2 SoSe 2027")}</div>`;
    await svc.syncNow(id);
    const next = await read();
    expect(next.course).toBeUndefined();
    expect(next.connection).toMatchObject({
      state: "connected",
      notice: "sdp.uni-freiburg.de still shows WiSe 2026/27.",
    });
    expect(next.meetings.map((m) => m.id)).toEqual(["mtg_other"]);
  } finally {
    await store.close();
  }
});
