// Invented student data. Never put real names, grades, course ids or files here.
import { deflateSync, crc32 } from "node:zlib";
import type { Assessment, Course, CourseMaterial, Source } from "@hayzen/contracts";
import { parseDueAt } from "../../../packages/core/src/index.ts";
import { importLocalMaterial } from "../../../apps/server/src/materials/service.ts";
import { createSqliteSemesterStore } from "../../../apps/server/src/store/sqlite-store.ts";

const UNI = "freiburg";
const TZ = "Europe/Berlin";
const now = Date.now();
const inDays = (days: number) => {
  const at = new Date(now + days * 86_400_000);
  at.setUTCHours(11, 0, 0, 0);
  return at.toISOString();
};

/** A small valid PDF with one line of text per page. */
function pdf(title: string, pages: number): Buffer {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({ length: pages }, (_, i) => `${4 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (let i = 0; i < pages; i++) {
    const text = `BT /F1 28 Tf 72 740 Td (${title} - page ${i + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    );
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return String(at).padStart(10, "0");
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${o} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** A plain orange PNG. */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.alloc(width * 3, Buffer.from([230, 140, 40])),
  ]);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export async function seed(dataDir: string): Promise<void> {
  const store = createSqliteSemesterStore({ dataDir });
  try {
    const syncedAt = new Date(now).toISOString();
    const course = (id: string, code: string, name: string, extra: Partial<Course> = {}) =>
      ({
        id: `crs_verify_${id}`,
        code,
        name,
        color: "denim",
        term: "Current Semester",
        universityId: UNI,
        ...extra,
      }) as Course;
    const robotics = course("rob", "Robotik", "Robotik: Grundlagen und Beispiele", {
      lmsUrl: "https://example.org/robotik",
      coursework: {
        points: 41.5,
        pointsSoFar: 78,
        courseMax: 140,
        passPoints: 70,
        sheetPoints: 36.5,
        tutorialPoints: 5,
        pendingSheets: 1,
        presentations: 1,
        requiredPresentations: 2,
        tutorials: [1, 2, 3, 4].map((sheet) => ({ sheet, attended: sheet !== 3 })),
        url: "https://example.org/robotik/repo",
        observedAt: syncedAt,
      },
    });
    const algebra = course("alg", "Algebra", "Algebra: Vorlesung", {
      color: "moss",
      lmsUrl: "https://ilias.uni-freiburg.de/go/crs/1",
    });

    const sources: Source[] = [];
    const work = (c: Course, n: number, due: string, extra: Partial<Assessment> = {}) => {
      const key = `${c.id}_${n}`;
      sources.push({
        id: `src_${key}`,
        courseId: c.id,
        kind: "ilias_exercise",
        title: `Blatt ${n}`,
        quote: `Due: ${due}`,
        url: "https://example.org/blatt",
        location: `ILIAS · ${c.code}`,
        observedAt: syncedAt,
        authority: "official",
      } as Source);
      return {
        id: `asmt_ilias_${key}`,
        courseId: c.id,
        title: `Blatt ${n}`,
        kind: "Assignment",
        due: parseDueAt(due, TZ),
        submissionTracked: false,
        state: "upcoming",
        weight: null,
        score: null,
        sourceIds: [`src_${key}`],
        ...extra,
      } as Assessment;
    };
    const graded = (score: number, displayedGrade: string) =>
      ({ state: "graded", score, displayedGrade, submissionTracked: true }) as const;
    const assessments = [
      work(robotics, 1, inDays(-28), graded(90, "18 / 20")),
      work(robotics, 2, inDays(-14), graded(92.5, "18.5 / 20")),
      work(robotics, 3, inDays(-3), { state: "submitted", submissionTracked: true }),
      work(robotics, 4, inDays(4)),
      work(robotics, 5, inDays(11)),
      work(algebra, 1, inDays(-7)),
      work(algebra, 2, inDays(6), { url: "https://example.org/algebra/2" }),
    ];

    const file = (id: string, title: string, fileName: string, mimeType: string) =>
      ({
        id: `mat_verify_${id}`,
        courseId: robotics.id,
        sourceKind: "ilias_file",
        modulePath: "Folien",
        title,
        fileName,
        mimeType,
        downloadState: "metadata",
        remoteUrl: `https://example.org/${fileName}`,
        createdAt: syncedAt,
        updatedAt: syncedAt,
      }) as CourseMaterial;

    await store.updateSettings({
      universityId: UNI,
      timezone: TZ,
      onboardingCompletedAt: syncedAt,
      shareUsage: false,
    });
    await store.applyBrightspaceSync({
      universityId: UNI,
      lmsDriver: "ilias_lms",
      courses: [robotics, algebra],
      assessments,
      sources,
      materials: [
        // No university session here, so opening this one fails as it does when signed out.
        file("remote", "Noch nicht geladen", "kapitel-9.pdf", "application/pdf"),
        file("link", "Aufzeichnung", "aufzeichnung.mp4", "application/vnd.hayzen.link"),
      ],
      proposedChanges: [
        {
          courseId: algebra.id,
          entityType: "assessment",
          entityId: assessments[6]!.id,
          entityTitle: "Blatt 2",
          field: "due",
          oldValue: assessments[6]!.due ?? null,
          newValue: parseDueAt(inDays(9), TZ),
          oldDisplay: inDays(6).slice(0, 10),
          newDisplay: inDays(9).slice(0, 10),
          reason: "ILIAS published a new due date.",
          proposedBy: "ilias_sync",
          sourceIds: [`src_${algebra.id}_2` as Source["id"]],
        },
      ],
      syncedAt,
    });
    for (const [fileName, mimeType, bytes] of [
      ["Skript.pdf", "application/pdf", pdf("Robotik Skript", 6)],
      ["Skizze.png", "image/png", png(600, 400)],
    ] as const)
      await importLocalMaterial(dataDir, store, {
        courseId: robotics.id,
        fileName,
        mimeType,
        modulePath: "Folien",
        content: bytes.toString("base64"),
      });
  } finally {
    await store.close();
  }
}
