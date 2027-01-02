const EXTENSIONS: Record<string, readonly string[]> = {
  "application/pdf": [".pdf"],
  "application/json": [".json"],
  "application/msword": [".doc"],
  "application/vnd.ms-powerpoint": [".ppt"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "image/gif": [".gif"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "text/csv": [".csv"],
  "text/html": [".html", ".htm"],
  "text/markdown": [".md", ".markdown"],
  "text/plain": [".txt"],
};

export function materialFileName(title: string, mimeType: string): string {
  const name = title.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").trim();
  const known = EXTENSIONS[mimeType];
  const own = known
    ? known.find((extension) => name.toLowerCase().endsWith(extension))
    : /\.[a-z0-9]{1,8}$/i.exec(name)?.[0];
  const stem = own ? name.slice(0, -own.length) : name;
  const extension = own ? name.slice(stem.length) : (known?.[0] ?? "");
  return (stem.slice(0, 100 - extension.length).trim() || "Hayzen file") + extension;
}

/** Saves text as a file through the browser's download flow (works in the desktop app too). */
export function downloadText(fileName: string, text: string, mime: string): void {
  downloadBlob(fileName, new Blob([text], { type: mime }));
}

export async function downloadMaterial(fileName: string, source: string): Promise<void> {
  const url = new URL(source);
  const token = url.searchParams.get("token");
  url.searchParams.delete("token");
  const response = await fetch(url, {
    redirect: "error",
    headers: token ? { authorization: "Bearer " + token } : {},
  });
  if (!response.ok) throw new Error("Could not download the original file.");
  downloadBlob(fileName, await response.blob());
}

function downloadBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
