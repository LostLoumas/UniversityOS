"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Printer, UserPlus } from "lucide-react";
import { createStaffAction, type CreateStaffState } from "@/app/actions/admin";
import { ActivationSlip, type SlipInstitution } from "@/components/activation-slip";
import { FormField, FormSection } from "@/components/form-field";
import { PrintButton } from "@/components/print-button";
import { ScopeSelect, type ScopeOptions } from "@/components/scope-select";
import {
  GRANTABLE,
  PERMISSIONS,
  ROLE_HINT,
  ROLE_LABEL,
  ROLE_PERMISSIONS,
  SCOPABLE_ROLES,
  STAFF_ROLES,
  type StaffRole,
} from "@/lib/permissions";

type Props = {
  domain: string;
  departments: { id: string; name: string; faculty: string }[];
  scopes: ScopeOptions;
  institution: SlipInstitution;
  origin: string;
};

export function NewStaff(props: Props) {
  const [round, setRound] = useState(0);
  return <StaffForm key={round} {...props} onNext={() => setRound((r) => r + 1)} />;
}

function StaffForm({ domain, departments, scopes, institution, origin, onNext }: Props & { onNext: () => void }) {
  const [state, action, pending] = useActionState<CreateStaffState, FormData>(createStaffAction, {});
  const [role, setRole] = useState<StaffRole>((state.values?.role as StaffRole) || "lecturer");
  const err = state.fieldErrors ?? {};
  const v = state.values;

  if (state.created) {
    const c = state.created;
    return (
      <div className="print-focus mx-auto max-w-2xl">
        <p className="no-print rise mb-5 rounded-xl bg-pass-soft px-4 py-3 text-[14px] text-pass">
          <b>{c.fullName}</b> tem conta como {c.roleLabel.toLowerCase()}. Entregue o código para activar o acesso.
        </p>
        <ActivationSlip
          student={null}
          staff={{ fullName: c.fullName, email: c.email, roleLabel: c.roleLabel, staffNumber: c.staffNumber }}
          code={c.code}
          expiresAt={c.expiresAt}
          institution={institution}
          origin={origin}
        />
        <div className="no-print mt-5 flex flex-wrap gap-2">
          <PrintButton className="btn btn-primary">
            <Printer size={16} /> Imprimir
          </PrintButton>
          <button type="button" className="btn btn-quiet" onClick={onNext}>
            <UserPlus size={16} /> Criar outra conta
          </button>
          <Link href={`/admin/utilizadores/${c.userId}`} className="btn btn-quiet">
            Ver conta
          </Link>
        </div>
      </div>
    );
  }

  // Server-side the form is re-validated; `key` keeps typed values after an error (uncontrolled inputs).
  const k = state.fieldErrors ? JSON.stringify(state.fieldErrors) : "fresh";

  return (
    <form action={action} key={k} className="card rise" noValidate>
      <FormSection title="Papel" description="Define o que a pessoa pode fazer. Pode acrescentar permissões abaixo.">
        <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
          {STAFF_ROLES.map((r) => (
            <label
              key={r}
              className={`flex cursor-pointer gap-3 rounded-xl border px-4 py-3 transition-colors ${
                role === r ? "border-rio bg-rio-soft/50" : "border-line hover:border-line-strong"
              }`}
            >
              <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="mt-1 accent-[var(--color-rio)]" />
              <span>
                <span className="block text-[14px] font-semibold">{ROLE_LABEL[r]}</span>
                <span className="block text-[12px] text-ink-3">{ROLE_HINT[r]}</span>
              </span>
            </label>
          ))}
        </div>
        {err.role && <p className="text-[12px] font-medium text-fail sm:col-span-2">{err.role}</p>}
      </FormSection>

      <FormSection title="Identificação">
        <FormField label="Nome completo" error={err.fullName} className="sm:col-span-2">
          <input name="fullName" className="field" defaultValue={v?.fullName} autoComplete="off" />
        </FormField>
        <FormField label="N.º do BI" error={err.biNumber} hint="Pedido na activação da conta.">
          <input name="biNumber" className="field font-mono uppercase" defaultValue={v?.biNumber} autoComplete="off" />
        </FormField>
        <FormField label="Telefone" required={false} error={err.phone}>
          <input name="phone" className="field tabular" inputMode="tel" placeholder="923 456 789" defaultValue={v?.phone} />
        </FormField>
        <FormField label="Email institucional" error={err.emailLocal} className="sm:col-span-2">
          <div className="flex">
            <input name="emailLocal" className="field rounded-r-none font-mono" placeholder="nome.apelido" defaultValue={v?.emailLocal} autoComplete="off" />
            <span className="grid place-items-center rounded-r-[10px] border border-l-0 border-line-strong bg-sunken px-3 font-mono text-[13px] text-ink-2">
              @{domain}
            </span>
          </div>
        </FormField>
      </FormSection>

      {role === "lecturer" && (
        <FormSection title="Docência">
          <FormField label="Departamento" required={false} error={err.departmentId} className="sm:col-span-2">
            <select name="departmentId" className="field" defaultValue={v?.departmentId ?? ""}>
              <option value="">Sem departamento</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · {d.faculty}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Título académico" required={false}>
            <select name="academicTitle" className="field" defaultValue={v?.academicTitle ?? ""}>
              <option value="">—</option>
              {["Licenciado", "Mestre", "Prof. Doutor", "Prof. Catedrático"].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </FormField>
          <FormField label="N.º de funcionário" required={false} error={err.staffNumber} hint="Vazio para gerar (D0001…).">
            <input name="staffNumber" className="field font-mono uppercase" defaultValue={v?.staffNumber} />
          </FormField>
        </FormSection>
      )}

      {SCOPABLE_ROLES.includes(role) && (
        <FormSection
          title="Âmbito"
          description={`Limite esta pessoa a uma faculdade ou a um curso: só valida e publica pautas, regista estudantes, define propinas e trata dos pagamentos dentro dele. Com âmbito, perde o que é da universidade inteira (${PERMISSIONS["regulamento.editar"].label.toLowerCase()} e a administração).`}
        >
          <FormField label="Trabalha para" required={false} error={err.scope} className="sm:col-span-2">
            <ScopeSelect options={scopes} defaultValue={v?.scope ?? ""} />
          </FormField>
        </FormSection>
      )}

      <FormSection title="Permissões adicionais" description="Além das do papel. Pode alterá-las depois na conta.">
        <ul className="space-y-2 sm:col-span-2">
          {GRANTABLE.map((p) => {
            const implied = ROLE_PERMISSIONS[role].includes(p);
            return (
              <li key={p}>
                <label className={`flex gap-3 text-[14px] ${implied ? "text-ink-3" : ""}`}>
                  <input
                    type="checkbox"
                    name="grants"
                    value={p}
                    disabled={implied}
                    defaultChecked={implied}
                    key={`${role}-${p}`}
                    className="mt-1 size-4 accent-[var(--color-rio)]"
                  />
                  <span>
                    {PERMISSIONS[p].label}
                    <span className="block text-[12px] text-ink-3">{implied ? "Incluída no papel." : PERMISSIONS[p].hint}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </FormSection>

      <div className="flex flex-wrap items-center justify-end gap-3 px-5 py-5 md:px-6">
        {state.error && (
          <p role="alert" className="text-[13px] font-medium text-fail">
            {state.error}
          </p>
        )}
        <button className="btn btn-primary" disabled={pending}>
          {pending ? "A criar…" : "Criar conta e gerar código"}
        </button>
      </div>
    </form>
  );
}
