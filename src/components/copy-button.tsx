"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Copies `value` (e.g. an IBAN without spaces) and says so for a moment. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // No clipboard (an old browser, or not allowed): the text is still there to select.
        }
      }}
      className="btn btn-quiet shrink-0 px-2.5 py-1 text-[12px]"
      aria-label={copied ? `${label} copiado` : `Copiar ${label}`}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      <span aria-live="polite">{copied ? "Copiado" : "Copiar"}</span>
    </button>
  );
}
