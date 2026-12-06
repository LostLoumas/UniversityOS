import type { ReactNode } from "react";
import { FileText, ImageIcon } from "lucide-react";
import { formatBytes } from "@/lib/uploads";

type File = { id: string; fileName: string; mimeType: string; sizeBytes: number };

/**
 * The documents of a justification request. Each opens in a new tab for whoever
 * may see it (`open`); otherwise only its name and size are shown.
 */
export function JustificationFiles({
  files,
  open = true,
  label = "Documentos do pedido",
  after,
}: {
  files: File[];
  open?: boolean;
  label?: string;
  /** Something next to each document, such as a button to take it back. */
  after?: (file: File) => ReactNode;
}) {
  if (!files.length) return null;
  return (
    <ul aria-label={label} className="mt-2 flex flex-wrap gap-2">
      {files.map((f) => {
        const Icon = f.mimeType === "application/pdf" ? FileText : ImageIcon;
        const body = (
          <>
            <Icon className="size-4 shrink-0 text-ink-3" aria-hidden />
            <span className="max-w-[16rem] truncate">{f.fileName}</span>
            <span className="text-ink-3">{formatBytes(f.sizeBytes)}</span>
          </>
        );
        return (
          <li key={f.id} className="flex items-center gap-1">
            {open ? (
              <a
                href={`/ficheiros/justificacoes/${f.id}`}
                target="_blank"
                rel="noopener"
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[13px] font-medium text-rio hover:border-rio"
              >
                {body}
              </a>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[13px] text-ink-2">{body}</span>
            )}
            {after?.(f)}
          </li>
        );
      })}
    </ul>
  );
}
