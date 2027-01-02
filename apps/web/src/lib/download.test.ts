import { expect, it, vi } from "vitest";
import { downloadMaterial, materialFileName } from "./download";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";

it.each([
  ["Sheet 3", "application/pdf", "Sheet 3.pdf"],
  ["Sheet 3.PDF", "application/pdf", "Sheet 3.PDF"],
  ["Photo.jpeg", "image/jpeg", "Photo.jpeg"],
  ["Week 1.2", PPTX, "Week 1.2.pptx"],
  ["notes.pdf", "text/plain", "notes.pdf.txt"],
  ['A/B: "why?"', "application/pdf", "A_B_ _why__.pdf"],
  ["  ", "image/png", "Hayzen file.png"],
  ["archive.zip", "application/zip", "archive.zip"],
  ["Dataset", "application/octet-stream", "Dataset"],
])("names %j (%s) as %j", (title, mimeType, expected) => {
  expect(materialFileName(title, mimeType)).toBe(expected);
});

it.each([
  ["a".repeat(150), "application/pdf", ".pdf"],
  [`${"a".repeat(150)}.docx`, "application/octet-stream", ".docx"],
])("shortens a long title without losing its extension", (title, mimeType, extension) => {
  expect(materialFileName(title, mimeType)).toBe("a".repeat(100 - extension.length) + extension);
});

it("sends the credential only in the request header and downloads a blob", async () => {
  const anchor = { download: "", href: "", click: vi.fn() };
  const request = vi.fn(async (_url: URL, _init: RequestInit) => new Response("document"));
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("document", { createElement: () => anchor });
  try {
    await downloadMaterial("lecture.pdf", "http://127.0.0.1:3000/files/abc?token=test");
    const [url, init] = request.mock.calls[0]!;
    expect(url.href).toBe("http://127.0.0.1:3000/files/abc");
    expect(init).toMatchObject({ headers: { authorization: "Bearer test" }, redirect: "error" });
    expect(anchor.href).toMatch(/^blob:/);
    expect(anchor.download).toBe("lecture.pdf");
    expect(anchor.click).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
