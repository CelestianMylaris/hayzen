import { expect, it } from "vitest";
import {
  isSdpHomeUrl,
  parseSdpMaterials,
  parseSdpTimeline,
  sdpFileUrl,
  sdpSite,
  sdpSignInUrl,
} from "./sdp.js";
import { getUniversity } from "./universities.js";

const site = sdpSite(getUniversity("freiburg"))!;
const tz = "Europe/Berlin";
const now = new Date("2027-01-02T10:00:00Z");
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** SvelteKit's answer: every value sits in one flat array and is referred to by position. */
function pageData(page: object): string {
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
  return JSON.stringify({
    type: "data",
    nodes: [{ type: "data", data: [{}] }, null, { type: "data", data: flat }],
  });
}
const signedOut = JSON.stringify({ type: "redirect", location: "/auth?next=%2Ftimeline" });

const item = (n: number, title: string, date: string, time: string, more: object = {}) => ({
  id: uuid(n),
  title,
  kind: "timeline",
  date,
  time: `${time}:00`,
  location: "online",
  details: "<p>Ein <strong>Satz</strong>.</p>",
  ...more,
});
const hours = { startTime: "16:00", endTime: "18:00", location: "Keller" };
const profile = {
  semester_name: "Wintersemester 2026/27",
  matriculation_number: 1234567,
  group_id: uuid(900),
  box_id: "12",
  box_returned: false,
  robot_model: "NXT",
  milestone_attendance: true,
  milestone_robot: true,
  report: null,
  contest_attendance: null,
  contest_robot: null,
  groups_uploads: {
    milestoneCode: `ws/milestoneCode/12_${uuid(900)}_2026-12-08T16-54-35-459Z.zip`,
  },
  appointments: [
    { type: "milestone", datetime: "2026-12-09T10:40:00+01:00" },
    { type: "pitch", datetime: "2027-02-12T11:30:00+01:00" },
  ],
};
const timeline = {
  session: { access_token: "secret-token" },
  timelineItems: [
    item(1, "Programmierübung 1", "2026-10-26", "18:00"),
    item(2, "Kastenausgabe", "2026-10-22", "17:30", { attendance_required: true }),
    item(3, "Meilenstein und Codeabgabe", "2026-12-09", "10:00", {
      end_date: "2026-12-11",
      end_time: "18:00:00",
      attendance_required: true,
      upload_path: "milestoneCode",
    }),
    item(4, "Abgabe Zwischenbericht", "2027-01-08", "22:00", { upload_path: "report" }),
    item(5, "Abgabe der überarbeiteten Zwischenberichte", "2027-01-24", "22:00"),
    item(6, "Abgabe Pitch", "2027-02-10", "20:00", { upload_path: "pitch" }),
    item(7, "Wettbewerb", "2027-02-12", "10:00", { attendance_required: true }),
    item(8, "Kastenrückgabe", "2027-02-15", "17:00"),
    item(9, "Betreuung", "2027-01-12", "16:00", {
      kind: "betreuung",
      end_time: "18:00:00",
      location: "Keller",
    }),
  ],
  my_current_profile: profile,
  competitionStart: "2027-02-12T09:12:30.000Z",
  excludedUploads: { design: false, pitch: true },
  webpage_control: [{ id: "reportUpload", data: { showFeedback: true } }],
};
const read = (change: object = {}, me: object = {}, at = now) => {
  const answer = parseSdpTimeline(
    pageData({ ...timeline, ...change, my_current_profile: { ...profile, ...me } }),
    tz,
    at,
  );
  if (answer.kind !== "ok") throw new Error(answer.kind);
  return answer.timeline;
};
const stateOf = (title: string, ...args: Parameters<typeof read>) =>
  read(...args).work.find((w) => w.title.startsWith(title))?.state;

it("lists deadlines at the time of the student's own group, with what is already done", () => {
  const { term, work, sessions } = read();
  expect(term).toBe("WiSe 2026/27");
  expect(work.map((w) => [w.title, w.due, w.state, w.tracked])).toEqual([
    ["Kastenausgabe", "2026-10-22T15:30:00.000Z", "submitted", true],
    ["Meilenstein und Codeabgabe", "2026-12-09T09:40:00.000Z", "passed", true],
    ["Abgabe Zwischenbericht", "2027-01-08T21:00:00.000Z", "upcoming", true],
    ["Abgabe Pitch", "2027-02-10T19:00:00.000Z", "excused", true],
    ["Wettbewerb", "2027-02-12T09:12:30.000Z", "upcoming", false],
    ["Kastenrückgabe", "2027-02-15T16:00:00.000Z", "upcoming", false],
  ]);
  expect(work[1]!.submittedAt).toBe("2026-12-08T16:54:35.459Z");
  expect(work[4]!.quote).toContain("Pitch: 12.02.2027, 11:30 Uhr");
  expect(work[2]!.quote).toContain("Ein Satz");
  expect(sessions).toEqual([
    { ...hours, id: uuid(9), firstDate: "2027-01-12", lastDate: "2027-01-12" },
  ]);
});

it("joins weekly sessions and splits them at a break", () => {
  const session = (n: number, date: string) =>
    item(n, "Betreuung", date, "16:00", {
      kind: "betreuung",
      end_time: "18:00:00",
      location: "Keller",
    });
  const timelineItems = [
    session(1, "2026-12-01"),
    session(2, "2026-12-03"),
    session(3, "2026-12-08"),
    session(4, "2027-01-12"),
    session(5, "2027-01-19"),
  ];
  expect(read({ timelineItems }).sessions).toEqual([
    { ...hours, id: uuid(1), firstDate: "2026-12-01", lastDate: "2026-12-08" },
    { ...hours, id: uuid(2), firstDate: "2026-12-03", lastDate: "2026-12-03" },
    { ...hours, id: uuid(4), firstDate: "2027-01-12", lastDate: "2027-01-19" },
  ]);
});

it("keeps an upload open until the end of its window without an appointment", () => {
  const milestone = read({}, { appointments: [] }).work.find((w) => w.title.startsWith("Meil"))!;
  expect(milestone.due).toBe("2026-12-11T17:00:00.000Z");
});

it("gives a result only when the site shows one", () => {
  const later = new Date("2027-01-20T10:00:00Z");
  const uploads = { groups_uploads: { report: "ws/report/12.pdf" } };
  expect(stateOf("Abgabe Zwischenbericht", {}, uploads)).toBe("submitted");
  expect(stateOf("Abgabe Zwischenbericht", {}, { report: true }, later)).toBe("passed");
  expect(stateOf("Abgabe Zwischenbericht", {}, { report: false }, later)).toBe("failed");
  const hidden = { webpage_control: [{ id: "reportUpload", data: { showFeedback: false } }] };
  expect(stateOf("Abgabe Zwischenbericht", hidden, { ...uploads, report: false }, later)).toBe(
    "submitted",
  );
  // After the own appointment, but while other groups still have theirs.
  const early = new Date("2026-12-10T10:00:00Z");
  const open = { milestone_robot: false, groups_uploads: {} };
  expect(stateOf("Meilenstein", {}, open, early)).toBe("upcoming");
  expect(stateOf("Meilenstein", {}, open)).toBe("failed");
});

it("asks for the revised report only after the first one failed", () => {
  const title = "Abgabe der überarbeiteten";
  expect(stateOf(title)).toBeUndefined();
  expect(stateOf(title, {}, { report: false })).toBe("upcoming");
});

it("tells signed out, not enrolled and a changed page apart", () => {
  const kind = (body: string) => parseSdpTimeline(body, tz, now).kind;
  expect(kind(signedOut)).toBe("signed_out");
  expect(kind(pageData({ ...timeline, my_current_profile: null }))).toBe("not_enrolled");
  expect(kind(pageData({ items: [] }))).toBe("unreadable");
  expect(kind("<!doctype html>")).toBe("unreadable");
  expect(kind("")).toBe("unreadable");
});

it("never returns the session or personal details", () => {
  const all = JSON.stringify(parseSdpTimeline(pageData(timeline), tz, now));
  expect(all).not.toMatch(/secret-token|1234567/);
  expect(all).not.toContain(uuid(900));
});

const entry = (n: number, more: object) => ({
  id: uuid(n),
  section_id: "s1",
  kind: "file",
  title: null,
  tab: null,
  updated_at: "2026-10-01T08:00:00.123456+00:00",
  ...more,
});
const signed = (path: string, origin = site.filesOrigin) =>
  `${origin}/storage/v1/object/sign/materials/${path}?token=t`;
const materials = pageData({
  sections: [{ id: "s1", title: "Übungen &amp; Beispiele" }],
  entries: [
    entry(1, { title: "Übungsblatt", file_path: "uebungen/a.pdf", file_name: "a.pdf" }),
    entry(2, { file_path: "code.zip", file_name: "code.zip" }),
    entry(3, { file_path: "ev3.pdf", file_name: "ev3.pdf", tab: "ev3" }),
    entry(4, { kind: "link", title: "Regelwerk", url: "/api/rulebook" }),
    entry(5, { kind: "link", title: "Skript", url: "javascript:alert(1)" }),
    entry(6, { kind: "code", title: "Hello World" }),
    entry(7, { file_path: "b.pdf", file_name: "b.pdf" }),
    entry(8, { file_path: "hidden.pdf", file_name: "hidden.pdf", section_id: "s2" }),
  ],
  signedUrls: {
    "uebungen/a.pdf": signed("uebungen/a.pdf"),
    "b.pdf": signed("b.pdf", "https://files.example.org"),
  },
  my_current_profile: { robot_model: "NXT" },
});

it("lists files and links for the student's own robot", () => {
  expect(
    parseSdpMaterials(materials, site)!.map((m) => [m.title, m.folder, m.isFile, m.url]),
  ).toEqual([
    ["Übungsblatt", "Übungen & Beispiele", true, `${site.origin}/materials`],
    ["code.zip", "Übungen & Beispiele", false, `${site.origin}/materials`],
    ["Regelwerk", "Übungen & Beispiele", false, `${site.origin}/api/rulebook`],
    ["b.pdf", "Übungen & Beispiele", true, `${site.origin}/materials`],
  ]);
  expect(parseSdpMaterials(signedOut, site)).toBeNull();
});

it("downloads only from the site's file store", () => {
  expect(sdpFileUrl(materials, uuid(1), site)).toEqual({
    kind: "ok",
    url: signed("uebungen/a.pdf"),
  });
  expect(sdpFileUrl(materials, uuid(7), site)).toBeNull();
  expect(sdpFileUrl(materials, uuid(99), site)).toBeNull();
  expect(sdpFileUrl(signedOut, uuid(1), site)).toEqual({ kind: "signed_out" });
});

it("recognizes the page that follows a sign-in", () => {
  expect(isSdpHomeUrl(sdpSignInUrl(site), site)).toBe(true);
  expect(isSdpHomeUrl(`${site.origin}/auth?next=%2Ftimeline`, site)).toBe(false);
  expect(isSdpHomeUrl("https://sdp.example.org/timeline", site)).toBe(false);
});
