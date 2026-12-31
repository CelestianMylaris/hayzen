import { runInNewContext } from "node:vm";
import { expect, it, vi } from "vitest";
import { iliasMembershipsPath } from "@hayzen/core/ilias";
import { buildIliasScript } from "./ilias-session-fetch.js";

const origin = "https://ilias.example.invalid";
const config = { driver: "ilias_lms", origin, timeZone: "Europe/Berlin" } as const;

function run(path: string, response: Response, url = origin + path, pageOrigin = origin) {
  Object.defineProperty(response, "url", { value: url });
  const fetch = vi.fn(async () => response);
  const context = { location: { origin: pageOrigin }, fetch, URL, AbortSignal, TextDecoder, btoa };
  return { fetch, result: runInNewContext(buildIliasScript(config, path)!, context) };
}
const html = (body: string) => new Response(body, { headers: { "content-type": "text/html" } });

it("refuses every path that is not a listed read", () => {
  expect(
    buildIliasScript(config, "/ilias.php?baseClass=ilrepositorygui&cmd=leave&ref_id=1"),
  ).toBeNull();
  expect(buildIliasScript(config, "https://evil.invalid/goto.php/crs/1")).toBeNull();
});

it("returns page text, and only from the campus origin", async () => {
  const page = run(iliasMembershipsPath, html("<p>Übung</p>"));
  expect(await page.result).toMatchObject({ status: 200, data: "<p>Übung</p>" });
  expect(page.fetch).toHaveBeenCalledWith(
    new URL(origin + iliasMembershipsPath),
    expect.objectContaining({ method: "GET", mode: "same-origin", credentials: "same-origin" }),
  );
  const elsewhere = run("/goto.php/crs/1", html(""), undefined, "https://idp.invalid");
  expect(await elsewhere.result).toMatchObject({ status: 0 });
  expect(elsewhere.fetch).not.toHaveBeenCalled();
});

it("returns file bytes intact and reports a login redirect as signed out", async () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256);
  const file = run(
    "/goto.php/file/4/download",
    new Response(bytes, { headers: { "content-type": "application/pdf" } }),
  );
  const { data } = await file.result;
  expect(data.contentType).toBe("application/pdf");
  expect(Buffer.from(data.base64, "base64").equals(Buffer.from(bytes))).toBe(true);

  const expired = run("/goto.php/crs/1", html("login"), `${origin}/login.php?target=crs_1`);
  expect(await expired.result).toMatchObject({ status: 401, redirectedToSso: true });
});
