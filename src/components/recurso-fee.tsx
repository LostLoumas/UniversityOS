import { ActionForm } from "@/components/action-form";
import { Card, CardHeader } from "@/components/ui";
import { readmitToRecursoAction, waiveResitFeeAction, withdrawForStudentAction } from "@/app/actions/grades";
import { formatDate, formatDateTime, formatKz } from "@/lib/locale";
import { RECURSO_FEE_STATE_LABEL, type RecursoFeeState } from "@/lib/recurso-fee";

type Fee = { state: RecursoFeeState; amountCents: number; reference: string; dueDate: string; exemption: string | null };

const TONE: Record<RecursoFeeState, string> = {
  paga: "text-pass",
  por_pagar: "text-warn",
  em_atraso: "text-fail",
  anulada: "text-ink-3",
  isenta: "text-rio",
};

/**
 * Where a student's resit fee stands, under their name on the Secretaria's
 * pauta: one short line, with the date while it is owed and the reference
 * (and an exemption's reason) on hover. `exempt` is the reason when their
 * record exempts them and they weren't charged. (The docente's pauta says
 * only that it is still owed.)
 */
export function RecursoFeeNote({ fee, exempt }: { fee?: Fee; exempt?: string }) {
  if (!fee) {
    return exempt ? (
      <span className="block text-[12px] text-rio" title={`Isenção: ${exempt}`}>
        <span className="font-semibold">Isento(a) no registo</span>
      </span>
    ) : null;
  }
  const owed = fee.state === "por_pagar" || fee.state === "em_atraso";
  return (
    <span
      className={`block text-[12px] ${TONE[fee.state]}`}
      title={`Taxa de ${formatKz(fee.amountCents)}, referência ${fee.reference}${fee.exemption ? `. Isenção: ${fee.exemption}` : ""}`}
    >
      <span className="font-semibold">{RECURSO_FEE_STATE_LABEL[fee.state]}</span>
      {owed && <span className="text-ink-3"> até {formatDate(fee.dueDate)}</span>}
    </span>
  );
}

type Withdrawn = Fee & {
  studentId: string;
  name: string;
  number: string;
  withdrawnAt: Date;
  /** The Secretaria member who recorded it; null when the student did it. */
  withdrawnBy: string | null;
  reason: string | null;
  readmittable: boolean;
};

/** The students who withdrew from a recurso, for the Secretaria, who may admit them again while the docente is entering it. */
export function RecursoWithdrawn({ sheetId, withdrawn }: { sheetId: string; withdrawn: Withdrawn[] }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Desistiram do exame"
        subtitle="Saíram da pauta antes do exame; a taxa por pagar foi anulada. Até o docente submeter a pauta e antes do exame, podem voltar a ser admitidos: a taxa já paga continua a valer, a anulada é cobrada de novo."
      />
      <ul className="divide-y divide-line border-t border-line text-[14px]">
        {withdrawn.map((r) => (
          <li key={r.studentId} className="grid gap-2 px-5 py-3 sm:grid-cols-[1fr_auto] sm:items-center">
            <div>
              <p>
                <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
              </p>
              {r.reason && <p className="text-[13px] text-ink-2">Motivo: {r.reason}</p>}
              <p className="flex flex-wrap gap-x-3 text-[12px] text-ink-3">
                <span>
                  {r.withdrawnBy ? `Registada por ${r.withdrawnBy}` : "Pelo próprio, no portal"} a {formatDateTime(r.withdrawnAt)}
                </span>
                <span>{r.state === "paga" ? `Taxa paga (${formatKz(r.amountCents)}), não devolvida` : r.state === "isenta" ? "Taxa isenta" : "Taxa anulada"}</span>
                <span className="font-mono">{r.reference}</span>
              </p>
            </div>
            {r.readmittable && (
              <ActionForm
                action={readmitToRecursoAction.bind(null, sheetId, r.studentId)}
                submitLabel="Voltar a admitir"
                pendingLabel="A admitir…"
                variant="quiet"
                confirm={`Voltar a admitir ${r.name} ao exame de recurso? ${
                  r.state === "paga" ? "A taxa já paga continua a valer." : r.state === "isenta" ? "A taxa continua isenta." : "A taxa é cobrada de novo."
                } O estudante e o docente são avisados.`}
                footerClassName="sm:justify-end [&_.btn]:h-8 [&_.btn]:px-3 [&_.btn]:text-[13px]"
              />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** On a recurso still being entered: record, with the reason, the withdrawal of a student who asked for it in person. */
export function RecursoWithdrawFor({ sheetId, students }: { sheetId: string; students: { studentId: string; name: string; number: string }[] }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Registar uma desistência"
        subtitle="Para o estudante que a pede na Secretaria, antes de o exame começar e de o docente lançar o dele. Sai da pauta e a taxa por pagar é anulada (a paga não é devolvida; a paga em parte acerta-se primeiro na Tesouraria). O estudante é informado do motivo; o docente, só de que saiu."
      />
      <ActionForm
        action={withdrawForStudentAction.bind(null, sheetId)}
        submitLabel="Registar a desistência"
        pendingLabel="A registar…"
        variant="danger"
        confirm="Registar a desistência do estudante? Sai da pauta do recurso. O estudante e o docente são avisados."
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
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Motivo da desistência</span>
          <input name="motivo" required minLength={5} maxLength={300} className="field" placeholder="Ex.: pediu-a pessoalmente na Secretaria" />
        </label>
      </ActionForm>
    </Card>
  );
}

/**
 * On a resit pauta not yet published: waive, with the reason, the fee of a
 * student who hasn't paid any of it (a bolsa, a decision of the direcção).
 * A student exempt for good is exempted on their record instead.
 */
export function RecursoWaive({ sheetId, students }: { sheetId: string; students: { studentId: string; name: string; number: string; reference: string }[] }) {
  return (
    <Card className="mt-6">
      <CardHeader
        title="Isentar da taxa"
        subtitle="Para um estudante que ainda não pagou nada desta taxa: a cobrança é anulada com o motivo, que o estudante recebe. Continua na pauta, e a isenção mantém-se se desistir e voltar a ser admitido. Para isentar de todas as taxas de exame, faça-o na ficha do estudante."
      />
      <ActionForm
        action={waiveResitFeeAction.bind(null, sheetId)}
        submitLabel="Isentar da taxa"
        pendingLabel="A isentar…"
        variant="quiet"
        confirm="Isentar o estudante desta taxa? A cobrança é anulada e o estudante é avisado com o motivo."
        resetOnSuccess
        className="grid gap-3 px-5 pb-5"
      >
        <fieldset className="grid gap-1 rounded-[12px] border border-line p-2 text-[14px]">
          <legend className="px-1 text-[13px] text-ink-3">Estudante</legend>
          {students.map((r) => (
            <label key={r.studentId} className="flex cursor-pointer items-center gap-2 rounded-[8px] px-2 py-1.5 hover:bg-canvas">
              <input type="radio" name="estudante" value={r.studentId} required className="size-4 accent-rio" />
              <span className="font-mono text-[12px] text-ink-3">{r.number}</span> {r.name}
              <span className="ml-auto hidden font-mono text-[12px] text-ink-3 sm:inline">{r.reference}</span>
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Motivo da isenção</span>
          <input name="motivo" required minLength={5} maxLength={300} className="field" placeholder="Ex.: bolseiro(a) da instituição, despacho n.º 12/2026" />
        </label>
      </ActionForm>
    </Card>
  );
}
