import { getViewer } from "@/lib/auth";
import { getJustificationFile } from "@/lib/dal/attendance";

/**
 * A document attached to a justification request, for the student who sent
 * it and the staff who decide justifications (see getJustificationFile).
 * Shown in the browser, never cached, never framed by another page, and
 * served as exactly the type its bytes were checked to be; an image may load
 * nothing else. Anyone else gets the same answer as for a missing document.
 */
export async function GET(_req: Request, ctx: RouteContext<"/ficheiros/justificacoes/[id]">) {
  const { id } = await ctx.params;
  const viewer = await getViewer();
  const file = viewer ? await getJustificationFile(viewer, id) : null;
  if (!file) return new Response("Documento não encontrado.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(file.content), {
    headers: {
      "Content-Type": file.mimeType,
      "Content-Length": String(file.content.byteLength),
      "Content-Disposition": `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      // The browser's own PDF viewer needs a policy loose enough to run; an image needs none at all.
      "Content-Security-Policy": file.mimeType === "application/pdf" ? "frame-ancestors 'none'; form-action 'none'; base-uri 'none'" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    },
  });
}
