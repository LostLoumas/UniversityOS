import { ActionForm } from "@/components/action-form";
import { Card, CardHeader, GradeValue, ResultPill } from "@/components/ui";
import { admitToEspecialAction, removeFromEspecialAction } from "@/app/actions/grades";
import type { ResitCandidate } from "@/lib/dal/grade-workflow";
import { EPOCH_LABEL, formatDateTime } from "@/lib/locale";
import { ReasonFields } from "./resit-panel";

/** On an época especial pauta still being entered: admit one more student, with the reason. */
export function EspecialAdmit({ sheetId, candidates }: { sheetId: string; candidates: ResitCandidate[] }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Admitir outro estudante"
        subtitle="Enquanto o docente lança a pauta, entre os que ainda não tiveram aprovação. O estudante e o docente são avisados; havendo taxa da época especial, é cobrada ao estudante (a que já tinha pago nesta pauta continua a valer)."
      />
      <ActionForm
        action={admitToEspecialAction.bind(null, sheetId)}
        submitLabel="Admitir à época especial"
        pendingLabel="A admitir…"
        resetOnSuccess
        className="grid gap-3 px-5 pb-5"
      >
        <fieldset className="grid gap-1 rounded-[12px] border border-line p-2 text-[14px]">
          <legend className="px-1 text-[13px] text-ink-3">Estudante</legend>
          {candidates.map((r) => (
            <label key={r.studentId} className="flex cursor-pointer items-center justify-between gap-3 rounded-[8px] px-2 py-1.5 hover:bg-canvas">
              <span className="flex items-center gap-2">
                <input type="radio" name="estudante" value={r.studentId} required className="size-4 accent-rio" />
                <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
              </span>
              <span className="flex items-center gap-2 text-[12px] text-ink-3">
                {r.epoch !== "normal" && EPOCH_LABEL[r.epoch]}
                <GradeValue value={r.final} className="text-[14px]" />
                <ResultPill result={r.result} />
              </span>
            </label>
          ))}
        </fieldset>
        <div className="-ml-6">
          <ReasonFields name="o estudante escolhido" />
        </div>
      </ActionForm>
    </Card>
  );
}

type Removable = { studentId: string; name: string; number: string };
type Removed = Removable & { removalReason: string | null; removedAt: Date; removedBy: string };

/**
 * On an época especial pauta still being entered: take a student off before
 * the docente enters their exam, with the reason (the student is told it).
 */
export function EspecialRemove({ sheetId, students }: { sheetId: string; students: Removable[] }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Retirar um estudante"
        subtitle="Antes de o docente lançar o exame dele. O estudante é informado do motivo; o docente, só de que saiu. A taxa por pagar é anulada (a paga não é devolvida). Pode ser admitido de novo."
      />
      <ActionForm
        action={removeFromEspecialAction.bind(null, sheetId)}
        submitLabel="Retirar da pauta"
        pendingLabel="A retirar…"
        variant="danger"
        confirm="Retirar o estudante da pauta da época especial? O estudante e o docente são avisados."
        resetOnSuccess
        className="grid gap-3 px-5 pb-5"
      >
        <fieldset className="grid gap-1 rounded-[12px] border border-line p-2 text-[14px]">
          <legend className="px-1 text-[13px] text-ink-3">Estudante</legend>
          {students.map((r) => (
            <label key={r.studentId} className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 hover:bg-canvas">
              <input type="radio" name="estudante" value={r.studentId} required className="size-4 accent-rio" />
              <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Motivo da saída</span>
          <input name="motivo" required minLength={5} maxLength={300} className="field" placeholder="Ex.: admitido por engano; o estudante desistiu do exame" />
        </label>
      </ActionForm>
    </Card>
  );
}

/** Students taken off the pauta, with who did it, when and why. */
export function EspecialRemoved({ removed }: { removed: Removed[] }) {
  return (
    <Card className="mt-6">
      <CardHeader title="Retirados da pauta" subtitle="Ficam no registo da época especial." />
      <ul className="divide-y divide-line border-t border-line text-[14px]">
        {removed.map((r) => (
          <li key={`${r.studentId}-${r.removedAt.toISOString()}`} className="px-5 py-3">
            <p>
              <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
            </p>
            <p className="text-[13px] text-ink-2">Motivo: {r.removalReason}</p>
            <p className="text-[12px] text-ink-3">
              Retirado(a) por {r.removedBy} a {formatDateTime(r.removedAt)}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
