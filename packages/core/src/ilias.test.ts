import { describe, expect, it } from "vitest";
import { parseAcademicTerm } from "./courses.js";
import {
  iliasCourseNames,
  iliasExercisePath,
  iliasMembershipsPath,
  isIliasFilePath,
  isIliasPagePath,
  isIliasSignedIn,
  parseGermanSemester,
  parseIliasDate,
  parseIliasExercise,
  parseIliasFeedback,
  parseIliasMemberships,
  parseIliasPage,
} from "./ilias.js";

const origin = "https://ilias.example.invalid";
const tz = "Europe/Berlin";
const config = { driver: "ilias_lms", origin, timeZone: tz } as const;
const now = new Date("2026-12-31T12:00:00Z");

const entry = (type: string, id: number, title: string) =>
  `<li class="il-std-item-container"><h4 class="il-item-title"><a href="${origin}/goto.php/${type}/${id}">${title}</a></h4>
   <button data-action="ilias.php?baseClass=ilrepositorygui&cmd=leave&ref_id=${id}">Beenden</button></li>`;
const memberships = (body: string) =>
  `<h3>Menü</h3><div id="block_dash_mem_0"><h2>Meine Kurse und Gruppen</h2>${body}</div><dialog><h3>Vergangenes</h3></dialog>`;
const row = (id: number, title: string, href: string, props: string[] = []) =>
  `<li id="item_row__other-${id}" class="ilCLI ilObjListRow"><h3 class="il_ContainerItemTitle">
   ${href ? `<a href="${href}" class="il_ContainerItemTitle">${title}</a>` : title}</h3>
   ${props.map((p) => `<span class="il_ItemProperty">\n${p}&nbsp;&nbsp;</span>`).join("")}</li>`;

const assignment = (id: number) =>
  `/ilias.php?baseClass=ilexercisehandlergui&cmdNode=d7:p3:5h&cmdClass=ilAssignmentPresentationGUI&ref_id=8&mode=all&from_overview=1&ass_id=${id}`;
const feedback = (id: number, file: string) =>
  `/ilias.php?baseClass=ilexercisehandlergui&cmdNode=d7:p3:5h:cx&cmdClass=ilexsubmissiongui&cmd=downloadFeedbackFile&ref_id=8&ass_id=${id}&mode=all&file=${file}`;

describe("ILIAS allowlist", () => {
  it("lets through reading pages and downloads only", () => {
    for (const path of [
      iliasMembershipsPath,
      iliasExercisePath("7"),
      "/goto.php/crs/1",
      "/goto.php/wiki/22",
    ])
      expect(isIliasPagePath(path)).toBe(true);
    for (const path of [
      "/ilias.php?baseClass=ilrepositorygui&cmd=leave&ref_id=1",
      "/ilias.php?baseClass=ilstartupgui&cmd=doLogout",
      iliasMembershipsPath + "&cmd=confirmedRemove",
      iliasExercisePath("7") + "&cmd=submissionScreen",
      iliasExercisePath("7").replace("showOverview", "submissionScreen"),
      iliasExercisePath("7&cmd=leave"),
      "/goto.php/crs/1/join",
      "//evil.invalid/goto.php/crs/1",
    ]) {
      expect(isIliasPagePath(path)).toBe(false);
      expect(isIliasFilePath(path)).toBe(false);
    }
    const file =
      "/ilias.php?baseClass=ilwikihandlergui&cmdNode=1a:2b&cmdClass=ilWikiPageGUI&cmd=downloadFile&ref_id=5&page=Start&wpg_id=6&file_id=il__file_7";
    expect(isIliasFilePath("/goto.php/file/4/download")).toBe(true);
    expect(isIliasFilePath(file)).toBe(true);
    expect(isIliasFilePath(file + "&cmd=leave")).toBe(false);
    expect(isIliasFilePath(file + "&rtoken=x")).toBe(false);
    expect(isIliasFilePath(file.replace("downloadFile", "leave"))).toBe(false);
  });

  it("lets through an assignment's page and its returned files, but no hand-in actions", () => {
    expect(isIliasPagePath(assignment(5))).toBe(true);
    expect(isIliasFilePath(assignment(5))).toBe(false);
    for (const path of [
      assignment(5) + "&cmd=startAssignment",
      assignment(5).replace("ilAssignmentPresentationGUI", "ilExSubmissionFileGUI"),
      assignment(5).replace("&ass_id=5", ""),
    ])
      expect(isIliasPagePath(path)).toBe(false);
    const returned = feedback(5, "Blatt+1+-+Korrektur.pdf");
    expect(isIliasFilePath(returned)).toBe(true);
    expect(isIliasPagePath(returned)).toBe(false);
    expect(isIliasFilePath(returned.replace("downloadFeedbackFile", "deleteFile"))).toBe(false);
    expect(isIliasFilePath(feedback(5, "..%2Fsecret.pdf"))).toBe(false);
    expect(isIliasFilePath(returned + "&member_id=9")).toBe(false);
  });

  it("tells a signed-in page from the public one", () => {
    expect(
      isIliasSignedIn('<a href="ilias.php?baseClass=ilstartupgui&cmd=doLogout&lang=de">'),
    ).toBe(true);
    expect(isIliasSignedIn('<a href="login.php?cmd=force_login">Anmelden</a>')).toBe(false);
  });
});

it("orders German semesters and keeps their names", () => {
  expect(parseAcademicTerm("WiSe 2026/27")).toEqual({
    season: "fall",
    year: 2026,
    label: "WiSe 2026/27",
  });
  expect(parseAcademicTerm("SoSe 2027")).toEqual({
    season: "summer",
    year: 2027,
    label: "SoSe 2027",
  });
});

it("reads German semesters", () => {
  expect(parseGermanSemester("Kurs | WiSe 26/27", tz)).toEqual({
    label: "WiSe 2026/27",
    endMs: Date.parse("2027-03-31T22:00:00Z"),
  });
  expect(parseGermanSemester("Wintersemester 2026/2027", tz)?.label).toBe("WiSe 2026/27");
  expect(parseGermanSemester("Kurs SoSe 2027", tz)).toEqual({
    label: "SoSe 2027",
    endMs: Date.parse("2027-09-30T22:00:00Z"),
  });
  expect(parseGermanSemester("WS 2026/29", tz)).toBeNull();
  expect(parseGermanSemester("Klassik 26", tz)).toBeNull();
});

it("shortens course titles", () => {
  expect(
    iliasCourseNames(
      "11LE99V-BScXYZ-4000, Sensorik: Prozesse und Teile, Vorlesung, deutsch | WiSe 2026/27",
    ),
  ).toEqual({ code: "Sensorik", name: "Sensorik: Prozesse und Teile" });
  expect(
    iliasCourseNames("Algebra I für Studierende der Informatik: Vorlesung | WiSe 26/27"),
  ).toEqual({
    code: "Algebra I",
    name: "Algebra I für Studierende der Informatik",
  });
  expect(iliasCourseNames("Optik (Physik 1) 11LE98V-BScABC-3001, 11LE98Ü-BscABC-3001")).toEqual({
    code: "Optik",
    name: "Optik (Physik 1)",
  });
});

it("reads absolute and relative dates in Berlin time", () => {
  expect(parseIliasDate("21. Dez. 2026, 15:37", now, tz)).toBe("2026-12-21T14:37:00.000Z");
  expect(parseIliasDate("3. Mär. 2026, 08:05", now, tz)).toBe("2026-03-03T07:05:00.000Z");
  expect(parseIliasDate("1. Jul. 2026, 08:05", now, tz)).toBe("2026-07-01T06:05:00.000Z");
  expect(parseIliasDate("Heute, 09:00", now, tz)).toBe("2026-12-31T08:00:00.000Z");
  expect(parseIliasDate("Gestern, 09:00", now, tz)).toBe("2026-12-30T08:00:00.000Z");
  expect(parseIliasDate("Morgen, 15:10", now, tz)).toBe("2027-01-01T14:10:00.000Z");
  expect(parseIliasDate("27. Juli 2019, 21:43", now, tz)).toBe("2019-07-27T19:43:00.000Z");
  expect(parseIliasDate("Version: 4", now, tz)).toBeUndefined();
  expect(parseIliasDate("31. Feb. 2026, 10:00", now, tz)).toBeUndefined();
});

it("joins groups to their course and drops finished semesters", () => {
  const html = memberships(
    `<h3>Algebra: Vorlesung | WiSe 26/27</h3>${entry("grp", 11, "3. Gruppe")}
     <h3>Analysis | SoSe 2026</h3>${entry("grp", 12, "Alte Gruppe")}
     <h3>Fakultät</h3>${entry("crs", 1, "Algebra: Vorlesung | WiSe 26/27")}
     ${entry("crs", 2, "Analysis | SoSe 2026")}${entry("crs", 3, "Optik")}${entry("grp", 13, "Lerngruppe")}`,
  );
  const courses = parseIliasMemberships(html, { ...config, universityId: "x" }, now);
  expect(courses.map((c) => [c.course.code, c.course.term, c.roots.map((r) => r.refId)])).toEqual([
    ["Algebra", "WiSe 2026/27", ["1", "11"]],
    ["Optik", "Current Semester", ["3"]],
    ["Lerngruppe", "Current Semester", ["13"]],
  ]);
  expect(courses[0]!.course.lmsUrl).toBe(`${origin}/goto.php/crs/1`);
  expect(() =>
    parseIliasMemberships("<html></html>", { ...config, universityId: "x" }, now),
  ).toThrow("Previous data was kept");
});

it("lists files and folders, and skips everything else", () => {
  const page = parseIliasPage(
    row(1, "Folien", `${origin}/goto.php/fold/1`) +
      row(2, "Blätter", "ilias.php?baseClass=ilWikiHandlerGUI&ref_id=2&cmd=view") +
      row(3, "Forum", `${origin}/goto.php/frm/3`) +
      row(8, "Abgaben", `${origin}/goto.php/exc/8`) +
      row(4, "Umfrage", "") +
      row(
        5,
        "Skript &amp; mehr",
        `${origin}/ilias.php?baseClass=ilrepositorygui&cmd=sendfile&ref_id=5`,
        ["pdf", "1.41 MB", "Version: 4", "21. Dez. 2026, 15:37"],
      ) +
      row(6, "Extern", "https://evil.invalid/goto.php/file/6") +
      row(7, "notiz.txt", `${origin}/goto.php/file/7`, ["txt"]) +
      `<div class="ilContainerBlock"><span class="il_ItemProperty">1. Jan. 2020, 10:00</span></div>
       <a class="ilc_flist_a_FileListItemLink" target="_blank" href="ilias.php?baseClass=ilwikihandlergui&cmd=downloadFile&ref_id=2&file_id=il__file_70">blatt01.pdf\t(221.99 KB)\t</a>`,
    config,
    now,
  );
  expect(page.containers).toEqual([
    { type: "fold", refId: "1", title: "Folien" },
    { type: "wiki", refId: "2", title: "Blätter" },
  ]);
  expect(page.exercises).toEqual([{ refId: "8", title: "Abgaben" }]);
  expect(page.files).toEqual([
    {
      key: "5",
      title: "Skript & mehr",
      fileName: "Skript & mehr.pdf",
      path: "/goto.php/file/5/download",
      modifiedAt: "2026-12-21T14:37:00.000Z",
      sizeMb: 1.41,
    },
    { key: "7", title: "notiz.txt", fileName: "notiz.txt", path: "/goto.php/file/7/download" },
    {
      key: "page_70",
      title: "blatt01",
      fileName: "blatt01.pdf",
      path: "/ilias.php?baseClass=ilwikihandlergui&cmd=downloadFile&ref_id=2&file_id=il__file_70",
    },
  ]);
});

it("reads deadlines and hand-ins, and skips sheets that have not opened", () => {
  const item = (id: number, title: string, props: Array<[string, string]>) =>
    `<li class="il-std-item-container"><h4 class="il-item-title"><a href="ilias.php?cmd=x&amp;ass_id=${id}">${title}</a></h4>
     ${props.map(([n, v]) => `<div><span class="il-item-property-name">${n}</span><span class="il-item-property-value">${v}</span></div>`).join("")}</li>`;
  const html =
    item(3, "3. Blatt", [
      ["Abgabetermin", "13. Jan. 2027, 15:10"],
      ["Datum der letzten Abgabe", "Bisher keine Abgabe"],
    ]) +
    item(4, "4. Blatt", [["Startet am", "13. Jan. 2027, 15:15"]]) +
    item(1, "1. Blatt", [
      ["Beendet am", "28. Okt. 2026, 15:10"],
      ["Anforderung", "Optional"],
      ["Datum der letzten Abgabe", "28. Okt. 2026, 13:30"],
      ["", ""],
    ]);
  expect(parseIliasExercise(html, config, now)).toEqual([
    { id: "3", title: "3. Blatt", dueAt: "2027-01-13T14:10:00.000Z" },
    {
      id: "1",
      title: "1. Blatt",
      dueAt: "2026-10-28T14:10:00.000Z",
      submittedAt: "2026-10-28T12:30:00.000Z",
    },
  ]);
});

it("lists the files a tutor returned once each, and only for the sheet that was opened", () => {
  const link = (path: string) =>
    `<p><a href="${path.slice(1).replaceAll("&", "&amp;")}">Download</a></p>`;
  const returned = feedback(5, "Blatt+1+-+Korrektur.pdf");
  const html =
    link("/ilias.php?cmd=submissionScreen&ass_id=5") +
    link(returned) +
    link(returned) +
    link(feedback(5, "%C3%9Cbung.pdf")) +
    link(feedback(6, "andere.pdf")) +
    `<a href="https://evil.invalid${returned}">Download</a>`;
  expect(parseIliasFeedback(html, config, "5")).toEqual([
    { fileName: "Blatt 1 - Korrektur.pdf", path: returned },
    { fileName: "Übung.pdf", path: feedback(5, "%C3%9Cbung.pdf") },
  ]);
  const overview = `<li class="il-std-item-container"><h4 class="il-item-title"><a href="${assignment(5).slice(1)}">1. Blatt</a></h4></li>`;
  expect(parseIliasExercise(overview, config, now)).toEqual([
    { id: "5", title: "1. Blatt", pagePath: assignment(5) },
  ]);
});
