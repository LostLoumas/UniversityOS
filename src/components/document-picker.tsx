"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip } from "lucide-react";
import { formatBytes, MAX_FILE_BYTES, MAX_UPLOAD_BYTES, UPLOAD_ACCEPT, uploadProblem } from "@/lib/uploads";

/**
 * A file input for the documents of a justification request: lists what was
 * chosen with its size, and stops the form (the browser's own message) when
 * a file is too big, of another type, or there are too many, before anything
 * is sent. The server checks again, by the files' own bytes.
 */
export function DocumentPicker({ room, label = "Documentos (opcional)" }: { room: number; label?: string }) {
  const [chosen, setChosen] = useState<{ name: string; size: number }[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // When the form is cleared after sending, so is the list of what was chosen.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const clear = () => {
      input.current?.setCustomValidity("");
      setChosen([]);
      setProblem(null);
    };
    form.addEventListener("reset", clear);
    return () => form.removeEventListener("reset", clear);
  }, []);
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">{label}</span>
      <span className="flex items-center gap-2 rounded-xl border border-dashed border-line-strong bg-canvas px-3 py-2.5 text-[13px] text-ink-2 focus-within:border-rio">
        <Paperclip className="size-4 shrink-0 text-ink-3" aria-hidden />
        <input
          ref={input}
          type="file"
          name="documentos"
          multiple={room > 1}
          accept={UPLOAD_ACCEPT}
          className="min-w-0 flex-1 text-[13px] file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-sunken file:px-2.5 file:py-1 file:font-semibold file:text-ink"
          onChange={(e) => {
            const input = e.currentTarget;
            const files = [...(input.files ?? [])];
            const total = files.reduce((n, f) => n + f.size, 0);
            const why =
              files.length > room
                ? `Escolha no máximo ${room} ${room === 1 ? "documento" : "documentos"}.`
                : (files.map(uploadProblem).find(Boolean) ??
                  (total > MAX_UPLOAD_BYTES ? `Os documentos somam ${formatBytes(total)}; de cada vez, o máximo é ${formatBytes(MAX_UPLOAD_BYTES)}.` : null));
            input.setCustomValidity(why ?? "");
            setProblem(why);
            setChosen(files.map((f) => ({ name: f.name, size: f.size })));
          }}
        />
      </span>
      {problem ? (
        <span role="alert" className="mt-1 block text-[12px] font-medium text-fail">
          {problem}
        </span>
      ) : chosen.length > 0 ? (
        <span className="mt-1 block text-[12px] text-ink-2">{chosen.map((f) => `${f.name} (${formatBytes(f.size)})`).join(" · ")}</span>
      ) : (
        <span className="mt-1 block text-[12px] text-ink-3">
          Atestado ou declaração, fotografado ou digitalizado: PDF, JPEG ou PNG, até {formatBytes(MAX_FILE_BYTES)} cada
          {room > 1 ? `, no máximo ${room}` : ""}. Só a Secretaria os vê.
        </span>
      )}
    </label>
  );
}
