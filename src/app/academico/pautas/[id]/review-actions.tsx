"use client";

import { useState, useTransition } from "react";
import { Check, Send, Undo2 } from "lucide-react";
import {
  publishSheetAction,
  returnSheetAction,
  validateSheetAction,
  type ActionResult,
} from "@/app/actions/grades";

type Status = "rascunho" | "submetida" | "validada" | "publicada" | "devolvida";

export function ReviewActions({
  sheetId,
  status,
  canValidate,
  canPublish,
}: {
  sheetId: string;
  status: Status;
  canValidate: boolean;
  canPublish: boolean;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>({});
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");

  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (r.ok) {
        setReturning(false);
        setReason("");
      }
    });

  const canReturn = canValidate && (status === "submetida" || status === "validada");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {status === "submetida" && canValidate && (
          <button className="btn btn-primary" disabled={pending} onClick={() => run(() => validateSheetAction(sheetId))}>
            <Check className="size-4" /> Validar pauta
          </button>
        )}
        {status === "validada" && canPublish && (
          <button className="btn btn-primary" disabled={pending} onClick={() => run(() => publishSheetAction(sheetId))}>
            <Send className="size-4" /> Publicar pauta
          </button>
        )}
        {canReturn && !returning && (
          <button className="btn btn-danger" disabled={pending} onClick={() => setReturning(true)}>
            <Undo2 className="size-4" /> Devolver ao docente
          </button>
        )}
      </div>

      {returning && (
        <div className="rounded-xl border border-line bg-canvas/60 p-3">
          <label className="block">
            <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Motivo da devolução</span>
            <textarea
              className="field h-auto min-h-20 py-2"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex.: a nota de exame do estudante 20250186 não coincide com a prova."
              autoFocus
            />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              className="btn btn-danger"
              disabled={pending || !reason.trim()}
              onClick={() => run(() => returnSheetAction(sheetId, reason))}
            >
              Devolver
            </button>
            <button className="btn btn-quiet" onClick={() => setReturning(false)}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <p aria-live="polite" className="text-[13px] font-semibold">
        {result.error && <span className="text-fail">{result.error}</span>}
        {result.ok && <span className="text-pass">{result.ok}</span>}
      </p>
    </div>
  );
}
