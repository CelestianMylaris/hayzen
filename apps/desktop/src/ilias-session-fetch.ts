import type { IliasDriverConfig } from "@hayzen/core";
import { isIliasFilePath, isIliasPagePath } from "@hayzen/core/ilias";

const MAX_PAGE_BYTES = 4 * 1024 * 1024;
export const MAX_ILIAS_FILE_BYTES = 20 * 1024 * 1024;

/**
 * Reads one allowlisted ILIAS page (as text) or file (as base64) inside the signed-in window. ILIAS marks its session
 * cookie SameSite=Lax, which a request from Electron's main process would leave out.
 */
export function buildIliasScript(config: IliasDriverConfig, path: string): string | null {
  const isFile = isIliasFilePath(path);
  if (!isFile && !isIliasPagePath(path)) return null;
  return `(async () => {
    const empty = {status:0, data:null, isJson:false, redirectedToSso:false};
    if (location.origin !== ${JSON.stringify(config.origin)}) return empty;
    const isFile = ${isFile};
    const limit = ${isFile ? MAX_ILIAS_FILE_BYTES : MAX_PAGE_BYTES};
    const r = await fetch(new URL(${JSON.stringify(path)}, location.origin), {
      method:"GET", mode:"same-origin", credentials:"same-origin", redirect:"follow",
      signal:AbortSignal.timeout(isFile ? 60000 : 20000)
    });
    if (r.status === 401 || new URL(r.url).pathname === "/login.php")
      return {...empty, status:401, redirectedToSso:true};
    if (r.status !== 200 || !r.body) return {...empty, status:r.status};
    const contentType = r.headers.get("content-type") || "application/octet-stream";
    if (!isFile && !contentType.includes("text/html")) return empty;
    const reader = r.body.getReader();
    const chunks = [];
    let bytes = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) { await reader.cancel(); return {...empty, status:413}; }
      chunks.push(value);
    }
    if (!isFile) {
      const decoder = new TextDecoder();
      return {...empty, status:200,
        data:chunks.map((c) => decoder.decode(c, {stream:true})).join("") + decoder.decode()};
    }
    let binary = "";
    for (const c of chunks)
      for (let i = 0; i < c.length; i += 32768)
        binary += String.fromCharCode.apply(null, c.subarray(i, i + 32768));
    return {...empty, status:200, data:{base64:btoa(binary), contentType}};
  })()`;
}
