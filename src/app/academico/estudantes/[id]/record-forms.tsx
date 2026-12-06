import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { ENROLLMENT_LABEL, ordinalYear, PROVINCES, REGIME_LABEL } from "@/lib/locale";
import { STATUS_ACTION, STATUS_CHANGES, type Regime, type StudentStatus } from "@/lib/registration";
import { SUGGESTION_LABEL, type Suggestion } from "@/lib/progression";
import { Pill } from "@/components/ui";
import {
  changeClassGroupAction,
  changeStatusAction,
  endResitFeeExemptionAction,
  enrolOwedAction,
  leaveOwedAction,
  leaveWithoutPrecedenceAction,
  revokePrecedenceWaiverAction,
  waivePrecedenceAction,
  renewEnrolmentAction,
  setResitFeeExemptionAction,
  updatePersonalDataAction,
} from "@/app/actions/student-records";

const PERSONAL_FIELDS = {
  nome: "Nome completo",
  bi: "N.º do BI",
  data_nascimento: "Data de nascimento",
  genero: "Género",
  telefone: "Telefone",
  email_pessoal: "Email pessoal",
  provincia: "Província",
  municipio: "Município",
  bairro: "Bairro / Comuna",
  morada: "Rua e casa",
};

const dmy = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");

type User = {
  fullName: string;
  biNumber: string | null;
  birthDate: string | null;
  gender: string | null;
  phone: string | null;
  personalEmail: string | null;
  province: string | null;
  municipality: string | null;
  neighbourhood: string | null;
  street: string | null;
};

/** Correct the identification and contact data, as on the BI. */
export function PersonalDataForm({ studentId, user }: { studentId: string; user: User }) {
  return (
    <ActionForm
      action={updatePersonalDataAction.bind(null, studentId)}
      submitLabel="Guardar correcções"
      fieldLabels={PERSONAL_FIELDS}
      className="grid gap-4 sm:grid-cols-2"
      footerClassName="sm:col-span-2"
    >
      <FormField label={PERSONAL_FIELDS.nome} className="sm:col-span-2">
        <input name="nome" required defaultValue={user.fullName} className="field" autoComplete="off" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.bi} hint="9 dígitos, 2 letras, 3 dígitos">
        <input name="bi" required defaultValue={user.biNumber ?? ""} maxLength={16} className="field font-mono uppercase" autoComplete="off" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.data_nascimento}>
        <input name="data_nascimento" required defaultValue={dmy(user.birthDate)} placeholder="DD/MM/AAAA" maxLength={10} inputMode="numeric" className="field tabular" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.genero}>
        <select name="genero" defaultValue={user.gender ?? ""} className="field">
          <option value="F">Feminino</option>
          <option value="M">Masculino</option>
        </select>
      </FormField>
      <FormField label={PERSONAL_FIELDS.telefone}>
        <input name="telefone" required defaultValue={user.phone?.replace(/^\+244/, "") ?? ""} inputMode="tel" className="field tabular" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.email_pessoal} required={false}>
        <input name="email_pessoal" type="email" defaultValue={user.personalEmail ?? ""} className="field" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.provincia}>
        <select name="provincia" defaultValue={user.province ?? "Luanda"} className="field">
          {PROVINCES.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </FormField>
      <FormField label={PERSONAL_FIELDS.municipio}>
        <input name="municipio" required defaultValue={user.municipality ?? ""} className="field" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.bairro} required={false}>
        <input name="bairro" defaultValue={user.neighbourhood ?? ""} className="field" />
      </FormField>
      <FormField label={PERSONAL_FIELDS.morada} required={false}>
        <input name="morada" defaultValue={user.street ?? ""} className="field" />
      </FormField>
    </ActionForm>
  );
}

type Group = { id: string; code: string; yearOfStudy: number; regime: Regime };

/** Another turma of the same curricular year this academic year, and the regime. */
export function TurmaForm({
  studentId,
  groups,
  classGroupId,
  regime,
  yearOfStudy,
  recorded,
}: {
  studentId: string;
  groups: Group[];
  classGroupId: string | null;
  regime: Regime;
  yearOfStudy: number;
  /** Disciplinas of the current turma with marks or attendance; closed ones stay with the turma. */
  recorded: { discipline: string; lessons: number; graded: boolean; closed: boolean }[];
}) {
  const options = groups.filter((g) => g.yearOfStudy === yearOfStudy);
  const carried = recorded.filter((r) => !r.closed);
  const staying = recorded.filter((r) => r.closed);
  return (
    <ActionForm
      action={changeClassGroupAction.bind(null, studentId)}
      submitLabel="Mudar"
      pendingLabel="A mudar…"
      confirm={
        carried.length
          ? "As disciplinas do estudante passam a ser as da nova turma, e as notas e presenças já registadas vão com ele. Os docentes são avisados. Continuar?"
          : "As disciplinas do estudante passam a ser as da nova turma. Continuar?"
      }
      fieldLabels={{ turma: "Turma", regime: "Regime", motivo: "Motivo" }}
      className="grid gap-4 sm:grid-cols-2"
      footerClassName="sm:col-span-2"
    >
      {recorded.length > 0 && (
        <div className="rounded-xl bg-sunken px-4 py-3 text-[13px] text-ink-2 sm:col-span-2">
          {carried.length > 0 && (
            <>
              <p className="font-semibold text-ink">Passam para a nova turma, na mesma disciplina:</p>
              <ul className="mt-1 list-disc pl-5">
                {carried.map((r) => (
                  <li key={r.discipline}>
                    {r.discipline}: {r.lessons} {r.lessons === 1 ? "aula registada" : "aulas registadas"}
                    {r.graded && ", notas lançadas"}
                  </li>
                ))}
              </ul>
            </>
          )}
          {staying.length > 0 && (
            <p className={carried.length ? "mt-2" : ""}>
              Ficam com esta turma, por a pauta estar fechada: {staying.map((r) => r.discipline).join(", ")}.
            </p>
          )}
          <p className="mt-2 text-[12px] text-ink-3">
            Só se muda para uma turma que tenha as mesmas disciplinas ainda em lançamento; uma pauta submetida tem de ser validada ou devolvida primeiro.
          </p>
        </div>
      )}
      <FormField label="Turma" hint={`Turmas do ${ordinalYear(yearOfStudy)} do curso. As disciplinas e o horário passam a ser os da turma.`}>
        <select name="turma" defaultValue={classGroupId ?? ""} className="field">
          <option value="">Sem turma</option>
          {options.map((g) => (
            <option key={g.id} value={g.id}>
              {g.code} · {REGIME_LABEL[g.regime]}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Regime">
        <select name="regime" defaultValue={regime} className="field">
          {(Object.entries(REGIME_LABEL) as [Regime, string][]).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField
        label="Motivo"
        required={carried.length > 0}
        hint={carried.length ? "Fica no registo das pautas e é enviado aos docentes das duas turmas." : "Fica no registo do estudante."}
        className="sm:col-span-2"
      >
        <textarea name="motivo" required={carried.length > 0} minLength={carried.length ? 5 : undefined} maxLength={300} rows={2} className="field h-auto py-2" />
      </FormField>
    </ActionForm>
  );
}

/** Suspend, annul, reactivate or close the matrícula, with a reason. */
export function StatusForm({ studentId, status }: { studentId: string; status: StudentStatus }) {
  const next = STATUS_CHANGES[status].filter((s): s is Exclude<StudentStatus, "inscrito"> => s !== "inscrito");
  if (!next.length) {
    return <p className="text-[13px] text-ink-2">Uma matrícula {ENROLLMENT_LABEL[status].replace("Matrícula ", "").toLowerCase()} já não muda de estado.</p>;
  }
  return (
    <ActionForm
      action={changeStatusAction.bind(null, studentId)}
      submitLabel="Alterar estado"
      pendingLabel="A alterar…"
      variant="danger"
      confirm="Alterar o estado da matrícula? O estudante é avisado com o motivo."
      fieldLabels={{ motivo: "Motivo", estado: "Novo estado" }}
      className="grid gap-3"
    >
      <FormField label="Novo estado">
        <select name="estado" className="field">
          {next.map((s) => (
            <option key={s} value={s}>
              {STATUS_ACTION[s]}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Motivo" hint="Fica no registo e é enviado ao estudante.">
        <textarea name="motivo" required minLength={5} maxLength={300} rows={2} className="field" placeholder="Ex.: a pedido do estudante (requerimento n.º 123)" />
      </FormField>
    </ActionForm>
  );
}

/** The current academic year's matrícula, for a student who hasn't renewed it yet. */
export function RenewForm({
  studentId,
  academicYear,
  durationYears,
  yearOfStudy,
  groups,
  hasFeePlan,
  suggestion,
  suggestedTurmaId,
}: {
  studentId: string;
  academicYear: string;
  durationYears: number;
  yearOfStudy: number;
  groups: Group[];
  hasFeePlan: boolean;
  /** From the disciplinas still owed (see src/lib/progression.ts). */
  suggestion?: Suggestion;
  suggestedTurmaId?: string | null;
}) {
  const years = Array.from({ length: durationYears }, (_, i) => i + 1);
  return (
    <ActionForm
      action={renewEnrolmentAction.bind(null, studentId)}
      submitLabel={`Renovar para ${academicYear}`}
      pendingLabel="A renovar…"
      fieldLabels={{ ano: "Ano curricular", turma: "Turma" }}
      className="grid gap-3"
    >
      {suggestion && (
        <p className="text-[13px] text-ink-2">
          <Pill t={suggestion.kind === "transita" ? "pass" : suggestion.kind === "repete" ? "warn" : suggestion.kind === "conclui" ? "rio" : "neutral"}>
            {SUGGESTION_LABEL[suggestion.kind]}
          </Pill>{" "}
          {suggestion.reason}
        </p>
      )}
      <FormField label="Ano curricular" hint="O seguinte, se transitou; o mesmo, se repete.">
        <select name="ano" defaultValue={suggestion?.year ?? Math.min(yearOfStudy + 1, durationYears)} className="field">
          {years.map((y) => (
            <option key={y} value={y}>
              {ordinalYear(y)}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Turma" required={false} hint="Da turma do ano escolhido; pode ficar para depois.">
        <select name="turma" defaultValue={suggestedTurmaId ?? ""} className="field">
          <option value="">Por atribuir</option>
          {years.map((y) => {
            const of = groups.filter((g) => g.yearOfStudy === y);
            return of.length ? (
              <optgroup key={y} label={ordinalYear(y)}>
                {of.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.code} · {REGIME_LABEL[g.regime]}
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </select>
      </FormField>
      <label className="flex items-start gap-2 text-[13px]">
        <input type="checkbox" name="facturas" defaultChecked={hasFeePlan} disabled={!hasFeePlan} className="mt-0.5 size-4 accent-rio" />
        <span>
          Lançar a matrícula e as propinas de {academicYear}
          {!hasFeePlan && <span className="block text-ink-3">O curso ainda não tem plano de propinas para este ano.</span>}
        </span>
      </label>
    </ActionForm>
  );
}

type OwedChoice = { id: string; discipline: string; code: string; yearOfStudy: number; classCode: string; semester: string; missing: { name: string; code: string }[] | null };

/** A disciplina still owed from an earlier year, taken this year with another turma. */
export function EnrolOwedForm({ studentId, choices }: { studentId: string; choices: OwedChoice[] }) {
  return (
    <ActionForm
      action={enrolOwedAction.bind(null, studentId)}
      submitLabel="Inscrever"
      pendingLabel="A inscrever…"
      fieldLabels={{ disciplina: "Disciplina" }}
      className="grid gap-3"
    >
      <FormField
        label="Disciplina"
        hint="De anos anteriores, ainda sem aprovação, aberta este ano noutra turma. Uma disciplina cujas precedências o estudante não fez nem está a fazer não pode ser escolhida. O estudante é avisado."
      >
        <select name="disciplina" required className="field" defaultValue={choices.find((o) => !o.missing)?.id ?? ""}>
          {choices.every((o) => o.missing) && (
            <option value="" disabled>
              Nenhuma disponível: faltam precedências
            </option>
          )}
          {choices.map((o) => (
            <option key={o.id} value={o.id} disabled={!!o.missing}>
              {o.discipline} ({o.code}) · turma {o.classCode} · {o.semester}
              {o.missing ? ` · falta ${o.missing.map((m) => m.code).join(", ")}` : ""}
            </option>
          ))}
        </select>
      </FormField>
    </ActionForm>
  );
}

type Waivable = { disciplineId: string; discipline: string; code: string; missing: { code: string }[] };

/** Let the student into a disciplina without the precedências they lack, with the reason. */
export function WaivePrecedenceForm({ studentId, waivable }: { studentId: string; waivable: Waivable[] }) {
  return (
    <ActionForm
      action={waivePrecedenceAction.bind(null, studentId)}
      submitLabel="Dispensar"
      pendingLabel="A dispensar…"
      variant="quiet"
      confirm="Dispensar o estudante das precedências desta disciplina? Pode ser inscrito(a) nela e deixa de ser assinalado(a). O estudante é avisado com o motivo."
      fieldLabels={{ disciplina: "Disciplina", motivo: "Motivo da dispensa" }}
      resetOnSuccess
      className="grid gap-3"
    >
      <FormField label="Disciplina">
        <select name="disciplina" required className="field">
          {waivable.map((w) => (
            <option key={w.disciplineId} value={w.disciplineId}>
              {w.discipline} ({w.code}) · falta {w.missing.map((m) => m.code).join(", ")}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Motivo da dispensa" hint="Fica no registo e é enviado ao estudante.">
        <textarea name="motivo" required minLength={5} maxLength={300} rows={2} className="field" placeholder="Ex.: equivalência a Estatística da universidade de origem, despacho n.º 8/2026" />
      </FormField>
    </ActionForm>
  );
}

/** End a dispensa. */
export function RevokeWaiverForm({ studentId, waiverId, discipline }: { studentId: string; waiverId: string; discipline: string }) {
  return (
    <ActionForm
      action={revokePrecedenceWaiverAction.bind(null, studentId, waiverId)}
      submitLabel="Terminar"
      pendingLabel="A terminar…"
      variant="danger"
      confirm={`Terminar a dispensa em ${discipline}? As precedências voltam a contar: se o estudante já a frequenta, continua, mas fica assinalado(a). O estudante é avisado.`}
      footerClassName="[&_.btn]:h-8 [&_.btn]:px-3 [&_.btn]:text-[13px]"
    />
  );
}

/** Put the student in a disciplina of their own turma they were left out of. */
export function EnrolLeftOutForm({ studentId, offeringId, discipline }: { studentId: string; offeringId: string; discipline: string }) {
  return (
    <ActionForm
      action={enrolOwedAction.bind(null, studentId)}
      submitLabel="Inscrever"
      pendingLabel="A inscrever…"
      variant="quiet"
      confirm={`Inscrever o estudante em ${discipline}, com a turma dele? As aulas e as provas entram no horário, e o estudante é avisado.`}
      footerClassName="[&_.btn]:h-8 [&_.btn]:px-3 [&_.btn]:text-[13px]"
    >
      <input type="hidden" name="disciplina" value={offeringId} />
    </ActionForm>
  );
}

/** Take the student out of a disciplina whose precedence they no longer meet. */
export function LeaveWithoutPrecedenceForm({ studentId, offeringId, discipline }: { studentId: string; offeringId: string; discipline: string }) {
  return (
    <ActionForm
      action={leaveWithoutPrecedenceAction.bind(null, studentId, offeringId)}
      submitLabel="Retirar da disciplina"
      pendingLabel="A retirar…"
      variant="danger"
      confirm={`Retirar o estudante de ${discipline}? As aulas e as provas saem do horário dele, e é avisado do motivo.`}
      footerClassName="[&_.btn]:h-8 [&_.btn]:px-3 [&_.btn]:text-[13px]"
    />
  );
}

/** Take the student out of a disciplina taken with another turma. */
export function LeaveOwedForm({ studentId, offeringId, discipline }: { studentId: string; offeringId: string; discipline: string }) {
  return (
    <ActionForm
      action={leaveOwedAction.bind(null, studentId, offeringId)}
      submitLabel="Retirar"
      pendingLabel="A retirar…"
      variant="danger"
      confirm={`Retirar o estudante de ${discipline}? As aulas e as provas saem do horário dele.`}
    />
  );
}

/** Exempting the student from the resit fees, with the reason; or ending the exemption. */
export function ResitExemptionForm({ studentId, exempt }: { studentId: string; exempt: boolean }) {
  if (exempt) {
    return (
      <ActionForm
        action={endResitFeeExemptionAction.bind(null, studentId)}
        submitLabel="Terminar a isenção"
        pendingLabel="A terminar…"
        variant="quiet"
        confirm="Terminar a isenção? Nas próximas admissões a recurso ou à época especial, as taxas são cobradas. As já isentas continuam isentas. O estudante é avisado."
      />
    );
  }
  return (
    <ActionForm
      action={setResitFeeExemptionAction.bind(null, studentId)}
      submitLabel="Isentar das taxas"
      pendingLabel="A isentar…"
      variant="quiet"
      confirm="Isentar o estudante das taxas de recurso e da época especial? As que tem por pagar em pautas ainda não publicadas são anuladas. O estudante é avisado com o motivo."
      fieldLabels={{ motivo: "Motivo da isenção" }}
      className="grid gap-3"
    >
      <FormField label="Motivo da isenção" hint="Fica no registo e é enviado ao estudante.">
        <textarea name="motivo" required minLength={5} maxLength={300} rows={2} className="field" placeholder="Ex.: bolseiro(a) da instituição, despacho n.º 12/2026" />
      </FormField>
    </ActionForm>
  );
}
