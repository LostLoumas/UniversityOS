import { requirePermission } from "@/lib/auth";
import { getInstitution } from "@/lib/dal/admin";
import { saveInstitutionAction } from "@/app/actions/admin";
import { ActionForm } from "@/components/action-form";
import { FormField, FormSection } from "@/components/form-field";
import { PageHeader } from "@/components/ui";
import { SettingsTabs } from "./tabs";
import { attendancePolicy } from "@/lib/attendance";
import { studentsPerInvigilator } from "@/lib/timetable";
import { PROGRESSION_BY, PROGRESSION_BY_LABEL, progressionRule, type ProgressionBy } from "@/lib/progression";
import { PROVINCES } from "@/lib/locale";
import { bankAccounts, formatIban, MAX_BANK_ACCOUNTS } from "@/lib/bank";
import { fullPaymentKinds, INVOICE_KINDS, kzInput, type InvoiceKind } from "@/lib/finance";
import { especialFeeCents, recursoFeeCents, resitFeeRequired } from "@/lib/recurso-fee";

export const metadata = { title: "Definições · Administração" };

const LABELS = {
  name: "Nome",
  shortName: "Sigla",
  nif: "NIF",
  email: "Email",
  phone: "Telefone",
  emailDomain: "Domínio de email",
  province: "Província",
  pautaVisibility: "Pautas",
  paymentReminderDays: "Aviso de pagamento",
  lateFeePercent: "Multa por atraso",
  lateFeeFrom: "Início das multas",
  attendanceMinPercent: "Assiduidade mínima",
  attendanceWarningPercent: "Aviso de assiduidade",
  attendanceLatesPerAbsence: "Atrasos por falta",
  attendanceEditDays: "Correcção pelo docente",
  studentsPerInvigilator: "Estudantes por vigilante",
  maxOwedToProgress: "Disciplinas em atraso para transitar",
  maxOwedCreditsToProgress: "Créditos em atraso para transitar",
  fullPaymentKinds: "Só se pagam por inteiro",
  progressionBy: "O que conta para transitar",
  recursoFee: "Taxa de recurso",
  especialFee: "Taxa da época especial",
  ...Object.fromEntries(
    Array.from({ length: MAX_BANK_ACCOUNTS }, (_, i) => [
      [`bank_${i}`, `Conta ${i + 1}: banco`],
      [`holder_${i}`, `Conta ${i + 1}: titular`],
      [`iban_${i}`, `Conta ${i + 1}: IBAN`],
    ]).flat(),
  ),
};

/** The kinds of charge, as the Tesouraria knows them (emolumentos cover documents and exam fees). */
const WHOLE_KIND_LABEL: Record<InvoiceKind, string> = {
  propina: "Propinas",
  matricula: "Matrículas",
  inscricao: "Confirmações de matrícula",
  emolumento: "Emolumentos (documentos e taxas de exame)",
  multa: "Multas por atraso",
};

/** What each way of counting means for the student. */
const PROGRESSION_HINT: Record<ProgressionBy, string> = {
  disciplinas: "Conta quantas disciplinas o estudante deve, seja qual for o peso de cada uma. O limite de créditos não se aplica.",
  creditos: "Soma os créditos das disciplinas que deve: duas leves podem pesar menos do que uma pesada. O limite de disciplinas não se aplica.",
  ambos: "Transita só dentro dos dois limites: nem mais disciplinas, nem mais créditos do que os indicados.",
};

const VISIBILITY = [
  { value: "numero", label: "Só o n.º de estudante", hint: "Os colegas aparecem pelo número. Recomendado." },
  { value: "nome", label: "Nome completo", hint: "Como na pauta afixada em papel." },
  { value: "apenas_proprio", label: "Só a própria linha", hint: "Cada estudante vê apenas a sua nota." },
] as const;

export default async function SettingsPage() {
  const viewer = await requirePermission("admin.definicoes");
  const inst = await getInstitution(viewer);
  const attendance = attendancePolicy(inst.settings);
  const accounts = bankAccounts(inst.settings);
  const recursoFee = recursoFeeCents(inst.settings);
  const especialFee = especialFeeCents(inst.settings);
  const rule = progressionRule(inst.settings);
  const wholeKinds = fullPaymentKinds(inst.settings);

  return (
    <>
      <PageHeader
        eyebrow="Administração"
        title="Definições da universidade"
        description="Identificação usada em pautas, recibos e comprovativos, e regras gerais do portal."
      />
      <SettingsTabs current="geral" />
      <ActionForm action={saveInstitutionAction} submitLabel="Guardar definições" fieldLabels={LABELS} className="card rise" footerClassName="px-5 py-5 md:px-6">
        <FormSection title="Identificação" description="Aparece no cabeçalho de documentos e comprovativos.">
          <FormField label="Nome" className="sm:col-span-2">
            <input name="name" className="field" defaultValue={inst.name} />
          </FormField>
          <FormField label="Sigla">
            <input name="shortName" className="field" defaultValue={inst.shortName} />
          </FormField>
          <FormField label="NIF" required={false} hint="10 dígitos.">
            <input name="nif" className="field font-mono" inputMode="numeric" defaultValue={inst.nif ?? ""} />
          </FormField>
        </FormSection>

        <FormSection title="Contactos">
          <FormField label="Email geral" required={false}>
            <input name="email" type="email" className="field" defaultValue={inst.email ?? ""} />
          </FormField>
          <FormField label="Telefone" required={false}>
            <input name="phone" className="field tabular" inputMode="tel" defaultValue={inst.phone ?? ""} />
          </FormField>
          <FormField label="Website" required={false} className="sm:col-span-2">
            <input name="website" className="field" defaultValue={inst.website ?? ""} />
          </FormField>
          <FormField label="Província" required={false}>
            <select name="province" className="field" defaultValue={inst.province ?? ""}>
              <option value="">—</option>
              {PROVINCES.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Município" required={false}>
            <input name="municipality" className="field" defaultValue={inst.municipality ?? ""} />
          </FormField>
          <FormField label="Morada" required={false} className="sm:col-span-2">
            <input name="address" className="field" defaultValue={inst.address ?? ""} />
          </FormField>
        </FormSection>

        <FormSection title="Contas" description="Os emails institucionais de novos estudantes e funcionários usam este domínio. As contas existentes não mudam.">
          <FormField label="Domínio de email" className="sm:col-span-2">
            <div className="flex">
              <span className="grid place-items-center rounded-l-[10px] border border-r-0 border-line-strong bg-sunken px-3 font-mono text-[13px] text-ink-2">
                nome.apelido@
              </span>
              <input name="emailDomain" className="field rounded-l-none font-mono" defaultValue={inst.emailDomain ?? ""} placeholder="universidade.ao" />
            </div>
          </FormField>
        </FormSection>

        <FormSection title="Pautas publicadas" description="Como os colegas aparecem quando um estudante abre uma pauta.">
          <div className="space-y-2 sm:col-span-2">
            {VISIBILITY.map((o) => (
              <label key={o.value} className="flex cursor-pointer gap-3 rounded-xl border border-line px-4 py-3 has-[:checked]:border-rio has-[:checked]:bg-rio-soft/50">
                <input
                  type="radio"
                  name="pautaVisibility"
                  value={o.value}
                  defaultChecked={inst.settings.pautaVisibility === o.value}
                  className="mt-1 accent-[var(--color-rio)]"
                />
                <span>
                  <span className="block text-[14px] font-semibold">{o.label}</span>
                  <span className="block text-[12px] text-ink-3">{o.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </FormSection>

        <FormSection
          title="Propinas"
          description="Avisos e multas aparecem nas notificações do estudante e na sua conta corrente. A multa é cobrada uma vez por propina, como uma prestação própria."
        >
          <FormField label="Aviso de pagamento" hint="Dias antes do prazo. 0 desliga os avisos.">
            <div className="flex items-center gap-2">
              <input name="paymentReminderDays" className="field w-24 tabular" inputMode="numeric" defaultValue={inst.settings.paymentReminderDays} />
              <span className="text-[14px] text-ink-2">dias antes</span>
            </div>
          </FormField>
          <FormField label="Multa por atraso" hint="Sobre o valor ainda em dívida. 0 = sem multas.">
            <div className="flex items-center gap-2">
              <input
                name="lateFeePercent"
                className="field w-24 tabular"
                inputMode="decimal"
                defaultValue={String(inst.settings.lateFeePercent).replace(".", ",")}
              />
              <span className="text-[14px] text-ink-2">%</span>
            </div>
          </FormField>
          <FormField
            label="Multar propinas que vencem a partir de"
            hint="Propinas com prazo anterior nunca são multadas. Obrigatório quando há multa."
            className="sm:col-span-2"
          >
            <input type="date" name="lateFeeFrom" className="field w-56" defaultValue={inst.settings.lateFeeFrom ?? ""} />
          </FormField>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1 text-[13px] font-semibold text-ink-2">Só se pagam por inteiro</legend>
            <p className="mb-2 text-[12px] text-ink-3">
              A Tesouraria regista só o valor em falta, de uma vez; as outras cobranças aceitam pagamentos parciais. O que já foi pago em parte paga-se pelo
              resto.
            </p>
            <div className="flex flex-wrap gap-2">
              {INVOICE_KINDS.map((k) => (
                <label
                  key={k}
                  className="flex cursor-pointer items-center gap-2 rounded-full border border-line px-3 py-1.5 text-[13px] has-[:checked]:border-rio has-[:checked]:bg-rio-soft/50"
                >
                  <input type="checkbox" name="fullPaymentKinds" value={k} defaultChecked={wholeKinds.includes(k)} className="accent-[var(--color-rio)]" />
                  {WHOLE_KIND_LABEL[k]}
                </label>
              ))}
            </div>
          </fieldset>
        </FormSection>

        <FormSection
          title="Pagamentos por transferência"
          description="As contas da universidade para transferências, depósitos e Multicaixa Express. Os estudantes vêem-nas em Propinas, com a referência a indicar; a Tesouraria vê-as ao registar o pagamento. Sem contas, o portal manda pedir os dados à Tesouraria."
        >
          {Array.from({ length: MAX_BANK_ACCOUNTS }, (_, i) => {
            const a = accounts[i];
            return (
              <fieldset key={i} className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
                <legend className="mb-3 text-[13px] font-semibold text-ink-3 uppercase">Conta {i + 1}</legend>
                <FormField label="Banco" required={false}>
                  <input name={`bank_${i}`} className="field" defaultValue={a?.bank ?? ""} placeholder="Nome do banco" />
                </FormField>
                <FormField label="Titular" required={false}>
                  <input name={`holder_${i}`} className="field" defaultValue={a?.holder ?? ""} placeholder={inst.name} />
                </FormField>
                <FormField label="IBAN" required={false} hint="AO e 23 algarismos, com ou sem espaços." className="sm:col-span-2">
                  <input
                    name={`iban_${i}`}
                    className="field font-mono tabular"
                    autoComplete="off"
                    spellCheck={false}
                    defaultValue={a ? formatIban(a.iban) : ""}
                    placeholder="AO06 0000 0000 0000 0000 0000 0"
                  />
                </FormField>
              </fieldset>
            );
          })}
        </FormSection>

        <FormSection
          title="Presenças"
          description="Contam só as aulas submetidas pelo docente. Faltas justificadas nunca contam contra o estudante. O estudante é avisado no portal quando desce abaixo do aviso e do mínimo, a partir da 4.ª aula."
        >
          <FormField label="Assiduidade mínima" hint="Abaixo disto o estudante perde o direito a exame.">
            <div className="flex items-center gap-2">
              <input name="attendanceMinPercent" className="field w-24 tabular" inputMode="numeric" defaultValue={attendance.minPercent} />
              <span className="text-[14px] text-ink-2">%</span>
            </div>
          </FormField>
          <FormField label="Aviso de assiduidade" hint="Igual ou acima do mínimo: avisa antes de lá chegar.">
            <div className="flex items-center gap-2">
              <input name="attendanceWarningPercent" className="field w-24 tabular" inputMode="numeric" defaultValue={attendance.warningPercent} />
              <span className="text-[14px] text-ink-2">%</span>
            </div>
          </FormField>
          <FormField label="Atrasos por falta" hint="Quantos atrasos contam como uma falta. 0 = atrasos não contam.">
            <div className="flex items-center gap-2">
              <input name="attendanceLatesPerAbsence" className="field w-24 tabular" inputMode="numeric" defaultValue={attendance.latesPerAbsence} />
              <span className="text-[14px] text-ink-2">atrasos = 1 falta</span>
            </div>
          </FormField>
          <FormField label="Correcção pelo docente" hint="Dias, depois de submeter a aula, em que o docente ainda a pode corrigir, com motivo. Depois disso, só a Secretaria.">
            <div className="flex items-center gap-2">
              <input name="attendanceEditDays" className="field w-24 tabular" inputMode="numeric" defaultValue={attendance.editDays} />
              <span className="text-[14px] text-ink-2">dias</span>
            </div>
          </FormField>
        </FormSection>

        <FormSection
          title="Provas"
          description="Quantas pessoas vigiam uma frequência ou exame: o docente da disciplina conta como uma. Uma prova com menos vigilantes do que os precisos fica assinalada nos horários."
        >
          <FormField label="Estudantes por vigilante" hint="Ex.: 40 = um vigilante por cada 40 estudantes inscritos. 0 = não verificar.">
            <div className="flex items-center gap-2">
              <input name="studentsPerInvigilator" className="field w-24 tabular" inputMode="numeric" defaultValue={studentsPerInvigilator(inst.settings)} />
              <span className="text-[14px] text-ink-2">estudantes</span>
            </div>
          </FormField>
        </FormSection>

        <FormSection
          title="Recurso e época especial"
          description="Cobradas a cada estudante admitido, por disciplina, e pagas na Tesouraria em 7 dias (ou até à véspera do exame, se for antes). Quem não for fazer o exame desiste no portal antes de ele começar, e a taxa por pagar é anulada. Cada curso pode ter as suas em Propinas."
        >
          <FormField label="Taxa de recurso" required={false} hint="Cobrada ao abrir a pauta de recurso. Vazio ou 0 = sem taxa.">
            <div className="flex items-center gap-2">
              <input name="recursoFee" className="field w-36 tabular" inputMode="decimal" defaultValue={recursoFee ? kzInput(recursoFee) : ""} placeholder="0,00" />
              <span className="text-[14px] text-ink-2">Kz</span>
            </div>
          </FormField>
          <FormField label="Taxa da época especial" required={false} hint="Cobrada ao admitir cada estudante. Vazio ou 0 = sem taxa.">
            <div className="flex items-center gap-2">
              <input name="especialFee" className="field w-36 tabular" inputMode="decimal" defaultValue={especialFee ? kzInput(especialFee) : ""} placeholder="0,00" />
              <span className="text-[14px] text-ink-2">Kz</span>
            </div>
          </FormField>
          <label className="flex cursor-pointer gap-3 rounded-xl border border-line px-4 py-3 has-[:checked]:border-rio has-[:checked]:bg-rio-soft/50 sm:col-span-2">
            <input type="checkbox" name="resitFeeRequired" defaultChecked={resitFeeRequired(inst.settings)} className="mt-1 accent-[var(--color-rio)]" />
            <span>
              <span className="block text-[14px] font-semibold">Só lança o exame quem pagou</span>
              <span className="block text-[12px] text-ink-3">
                Sem a taxa paga (ou anulada pela Tesouraria), o docente só pode lançar a falta, e a pauta não é submetida nem validada com um exame por pagar. Desligado, quem não pagou fica só assinalado na pauta.
              </span>
            </span>
          </label>
        </FormSection>

        <FormSection
          title="Matrículas"
          description="Ao renovar as matrículas de uma turma, o portal sugere o ano de cada estudante pelas disciplinas do plano que ainda não fez. A Secretaria confirma cada renovação e pode escolher outro ano."
        >
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="mb-2 text-[13px] font-semibold text-ink-2">O que conta para transitar</legend>
            {PROGRESSION_BY.map((by) => (
              <label key={by} className="flex cursor-pointer gap-3 rounded-xl border border-line px-4 py-3 has-[:checked]:border-rio has-[:checked]:bg-rio-soft/50">
                <input type="radio" name="progressionBy" value={by} defaultChecked={rule.by === by} className="mt-1 accent-[var(--color-rio)]" />
                <span>
                  <span className="block text-[14px] font-semibold">{PROGRESSION_BY_LABEL[by]}</span>
                  <span className="block text-[12px] text-ink-3">{PROGRESSION_HINT[by]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <FormField label="Disciplinas em atraso para transitar" hint="Com até este número de disciplinas em atraso, o estudante passa ao ano seguinte; com mais, repete. 0 = só transita com tudo aprovado.">
            <div className="flex items-center gap-2">
              <input name="maxOwedToProgress" className="field w-24 tabular" inputMode="numeric" defaultValue={rule.maxOwed} />
              <span className="text-[14px] text-ink-2">disciplinas</span>
            </div>
          </FormField>
          <FormField label="Créditos em atraso para transitar" hint="A soma dos créditos das disciplinas em atraso, como estão no plano curricular. 0 = só transita com tudo aprovado.">
            <div className="flex items-center gap-2">
              <input name="maxOwedCreditsToProgress" className="field w-24 tabular" inputMode="numeric" defaultValue={rule.maxCredits} />
              <span className="text-[14px] text-ink-2">créditos</span>
            </div>
          </FormField>
        </FormSection>

      </ActionForm>
    </>
  );
}
