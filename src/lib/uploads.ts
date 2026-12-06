/**
 * Documents a student attaches to an absence justification request (an
 * atestado médico, a declaração): what is accepted, checked by the file's own
 * bytes rather than its name or the type the browser claims. Shared by the
 * form, which warns before sending, and the server, which decides.
 */

export const UPLOAD_TYPES = {
  "application/pdf": { label: "PDF", ext: "pdf" },
  "image/jpeg": { label: "JPEG", ext: "jpg" },
  "image/png": { label: "PNG", ext: "png" },
} as const;

export type UploadType = keyof typeof UPLOAD_TYPES;

/** At most this many documents per request, each at most this size. */
export const MAX_FILES = 3;
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** What one form may send in all (the server's limit for a form is a little above it, in next.config.ts). */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** For the file input's `accept`. */
export const UPLOAD_ACCEPT = [...Object.keys(UPLOAD_TYPES), ".pdf", ".jpg", ".jpeg", ".png"].join(",");

/** What the file really is, from its first bytes: a PDF, a JPEG or a PNG, or null. */
export function sniffUpload(bytes: Uint8Array): UploadType | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf"; // %PDF-
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  return null;
}

/**
 * The name shown and offered on download: no folders, no control or
 * path characters, at most 120 characters, and the extension of what the
 * file really is.
 */
export function cleanFileName(name: string, type: UploadType) {
  const base = (name.split(/[\\/]/).pop() ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .slice(0, 110)
    .replace(/^\.+/, "")
    .trim();
  return `${base || "documento"}.${UPLOAD_TYPES[type].ext}`;
}

/** "320 KB", "1,4 MB". */
export function formatBytes(n: number) {
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** Why a chosen file can't go, or null: for the form, before anything is sent. */
export function uploadProblem(file: { name: string; size: number; type: string }) {
  if (file.size === 0) return `${file.name}: o ficheiro está vazio.`;
  if (file.size > MAX_FILE_BYTES) return `${file.name}: tem ${formatBytes(file.size)}; o máximo é ${formatBytes(MAX_FILE_BYTES)}.`;
  const byName = /\.(pdf|jpe?g|png)$/i.test(file.name);
  if (!(file.type in UPLOAD_TYPES) && !byName) return `${file.name}: só se aceitam PDF, JPEG ou PNG.`;
  return null;
}
