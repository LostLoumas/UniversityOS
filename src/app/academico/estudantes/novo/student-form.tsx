"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Printer, UserPlus } from "lucide-react";
import { registerStudentAction, type RegisterState } from "@/app/actions/registration";
import { ActivationSlip, type SlipInstitution } from "@/components/activation-slip";
import { FormField, FormSection } from "@/components/form-field";
import { PrintButton } from "@/components/print-button";
import { PROVINCES, REGIME_LABEL, formatKz } from "@/lib/locale";
import type { Regime, StudentColumn, StudentRowInput } from "@/lib/registration";

export type FormContext = {
  currentYear: number;
  academicYear: string | null;
  courses: { id: string; code: string; name: string; durationYears: number; plan: { enrollment: number; monthly: number } | null }[];
  classGroups: { code: string; courseId: string; yearOfStudy: number; regime: Regime }[];
};

type Props = { ctx: FormContext; institution: SlipInstitution; origin: string };

/** Remounting the form (new key) clears the previous result for the next student. */
export function RegisterStudent(props: Props) {
  const [round, setRound] = useState(0);
  return <StudentForm key={round} {...props} onNext={() => setRound((r) => r + 1)} />;
}

function StudentForm({ ctx, institution, origin, onNext }: Props & { onNext: () => void }) {
  const [state, action, pending] = useActionState<RegisterState, FormData>(registerStudentAction, {});
  const first = ctx.courses[0];
  const [values, setV] = useState<StudentRowInput>({ curso: first?.code ?? "", ano: "1", regime: "regular", ano_ingresso: String(ctx.currentYear), genero: "", provincia: "Luanda" });
  const [fees, setFees] = useState(true);
  const set = (k: StudentColumn) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((p) => ({ ...p, [k]: e.target.value }));
  const err = state.errors ?? {};

  if (state.slip) {
    return (
      <div className="print-focus mx-auto max-w-2xl">
        <div className="no-print rise mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-pass-soft px-4 py-3 text-[14px] text-pass">
          <span>
            <b>{state.slip.fullName}</b> ficou registado(a)
            {state.slip.invoicesCreated > 0 && <> · {state.slip.invoicesCreated} facturas lançadas</>}
            {state.slip.disciplinesEnrolled > 0 && <> · inscrito(a) em {state.slip.disciplinesEnrolled} disciplinas</>}.
          </span>
        </div>
        <ActivationSlip
          student={state.slip}
          code={state.slip.activationCode}
          expiresAt={state.slip.activationExpiresAt}
          institution={institution}
          origin={origin}
        />
        <p className="no-print mt-3 text-[13px] text-ink-3">
          Imprima ou entregue agora: o código não volta a ser mostrado. Se se perder, gere um novo na ficha do estudante.
        </p>
        <div className="no-print mt-5 flex flex-wrap gap-2">
          <PrintButton className="btn btn-primary">
            <Printer size={16} /> Imprimir comprovativo
          </PrintButton>
          <button type="button" className="btn btn-quiet" onClick={onNext}>
            <UserPlus size={16} /> Registar outro estudante
          </button>
          <Link href={`/academico/estudantes/${state.slip.studentId}`} className="btn btn-quiet">
            Ver ficha
          </Link>
        </div>
      </div>
    );
  }

  const course = ctx.courses.find((c) => c.code === values.curso);
  const year = Number(values.ano);
  const groups = ctx.classGroups.filter((g) => g.courseId === course?.id && g.yearOfStudy === year);

  return (
    <form action={action} className="card rise" noValidate>
      <FormSection title="Identificação" description="Como consta no Bilhete de Identidade.">
        <FormField label="Nome completo" error={err.nome} className="sm:col-span-2">
          <input name="nome" className="field" autoComplete="off" value={values.nome ?? ""} onChange={set("nome")} />
        </FormField>
        <FormField label="N.º do BI" error={err.bi} hint="9 dígitos, 2 letras, 3 dígitos">
          <input
            name="bi"
            className="field font-mono uppercase"
            autoComplete="off"
            maxLength={16}
            placeholder="005678123LA042"
            value={values.bi ?? ""}
            onChange={set("bi")}
          />
        </FormField>
        <FormField label="Data de nascimento" error={err.data_nascimento}>
          <input
            name="data_nascimento"
            className="field tabular"
            inputMode="numeric"
            placeholder="DD/MM/AAAA"
            maxLength={10}
            value={values.data_nascimento ?? ""}
            onChange={set("data_nascimento")}
          />
        </FormField>
        <FormField label="Género" error={err.genero}>
          <select name="genero" className="field" value={values.genero ?? ""} onChange={set("genero")}>
            <option value="" disabled>
              Escolher…
            </option>
            <option value="F">Feminino</option>
            <option value="M">Masculino</option>
          </select>
        </FormField>
      </FormSection>

      <FormSection title="Contacto e morada" description="O estudante recebe avisos neste telefone.">
        <FormField label="Telefone" error={err.telefone}>
          <div className="flex">
            <span className="grid place-items-center rounded-l-[10px] border border-r-0 border-line-strong bg-sunken px-3 text-[14px] text-ink-2">
              +244
            </span>
            <input
              name="telefone"
              className="field rounded-l-none tabular"
              inputMode="tel"
              placeholder="923 456 789"
              value={values.telefone ?? ""}
              onChange={set("telefone")}
            />
          </div>
        </FormField>
        <FormField label="Email pessoal" required={false} error={err.email_pessoal}>
          <input name="email_pessoal" type="email" className="field" value={values.email_pessoal ?? ""} onChange={set("email_pessoal")} />
        </FormField>
        <FormField label="Província" error={err.provincia}>
          <select name="provincia" className="field" value={values.provincia ?? ""} onChange={set("provincia")}>
            {PROVINCES.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </FormField>
        <FormField label="Município" error={err.municipio}>
          <input name="municipio" className="field" value={values.municipio ?? ""} onChange={set("municipio")} />
        </FormField>
        <FormField label="Bairro / Comuna" required={false}>
          <input name="bairro" className="field" value={values.bairro ?? ""} onChange={set("bairro")} />
        </FormField>
        <FormField label="Rua e casa" required={false}>
          <input name="morada" className="field" value={values.morada ?? ""} onChange={set("morada")} />
        </FormField>
      </FormSection>

      <FormSection title="Matrícula" description={ctx.academicYear ? `Ano lectivo ${ctx.academicYear}.` : undefined}>
        <FormField label="Curso" error={err.curso} className="sm:col-span-2">
          <select
            name="curso"
            className="field"
            value={values.curso ?? ""}
            onChange={(e) => setV((p) => ({ ...p, curso: e.target.value, turma: "" }))}
          >
            {ctx.courses.map((c) => (
              <option key={c.id} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Ano curricular" error={err.ano}>
          <select
            name="ano"
            className="field"
            value={values.ano ?? "1"}
            onChange={(e) => setV((p) => ({ ...p, ano: e.target.value, turma: "" }))}
          >
            {Array.from({ length: course?.durationYears ?? 5 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}.º ano
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label="Turma"
          error={err.turma}
          hint={groups.length === 0 ? "Sem turmas para este ano. Pode atribuir mais tarde." : "Inscreve nas disciplinas da turma."}
        >
          <select
            name="turma"
            className="field"
            value={values.turma ?? ""}
            onChange={(e) => {
              const g = groups.find((x) => x.code === e.target.value);
              setV((p) => ({ ...p, turma: e.target.value, regime: g?.regime ?? p.regime }));
            }}
          >
            <option value="">Por atribuir</option>
            {groups.map((g) => (
              <option key={g.code} value={g.code}>
                {g.code} · {REGIME_LABEL[g.regime]}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Regime" error={err.regime}>
          <select name="regime" className="field" value={values.regime ?? "regular"} onChange={set("regime")}>
            {Object.entries(REGIME_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Ano de ingresso" error={err.ano_ingresso}>
          <input
            name="ano_ingresso"
            className="field tabular"
            inputMode="numeric"
            maxLength={4}
            value={values.ano_ingresso ?? ""}
            onChange={set("ano_ingresso")}
          />
        </FormField>
        <details className="sm:col-span-2" open={!!values.numero || !!err.numero}>
          <summary className="cursor-pointer text-[13px] font-semibold text-rio">Estudante que já tem n.º (transferência)</summary>
          <FormField label="N.º de estudante" error={err.numero} hint="Deixe vazio para gerar automaticamente." className="mt-3 max-w-xs">
            <input name="numero" className="field font-mono" inputMode="numeric" value={values.numero ?? ""} onChange={set("numero")} />
          </FormField>
        </details>
      </FormSection>

      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5 md:px-6">
        <label className="flex max-w-md items-start gap-3 text-[14px]">
          <input
            type="checkbox"
            name="generateFees"
            checked={fees}
            onChange={(e) => setFees(e.target.checked)}
            className="mt-1 size-4 accent-[var(--color-rio)]"
          />
          <span>
            Lançar matrícula e propinas
            <span className="block text-[12px] text-ink-3">
              {course?.plan
                ? `Matrícula ${formatKz(course.plan.enrollment)} + propina ${formatKz(course.plan.monthly)}/mês, a partir deste mês.`
                : "Este curso ainda não tem plano de propinas definido."}
            </span>
          </span>
        </label>
        <div className="flex items-center gap-3">
          {state.error && (
            <p role="alert" className="text-[13px] font-medium text-fail">
              {state.error}
            </p>
          )}
          <button className="btn btn-primary" disabled={pending}>
            {pending ? "A registar…" : "Registar estudante"}
          </button>
        </div>
      </div>
    </form>
  );
}
