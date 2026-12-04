import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import { getUserDetail, listScopeOptions, type ActivityEntry } from "@/lib/dal/admin";
import { scopeName } from "@/lib/dal/scope";
import { getInstitutionHeader } from "@/lib/dal/registration";
import { siteOrigin } from "@/lib/origin";
import { changeRoleAction, issueCodeAction, reactivateAction, setGrantsAction, setScopeAction, suspendAction } from "@/app/actions/admin";
import { ScopeSelect, scopeValue } from "@/components/scope-select";
import { ActionForm } from "@/components/action-form";
import { ActivityList } from "@/components/activity-list";
import { CodeIssuer } from "@/components/code-issuer";
import { Card, CardHeader, EmptyState, PageHeader, Pill, TextLink } from "@/components/ui";
import { formatDate, formatDateTime, formatPhone } from "@/lib/locale";
import {
  ALL_PERMISSIONS,
  GRANTABLE,
  PERMISSIONS,
  ROLE_HINT,
  ROLE_LABEL,
  ROLE_PERMISSIONS,
  SCOPABLE,
  SCOPABLE_ROLES,
  STAFF_ROLES,
} from "@/lib/permissions";
import { ACTIVATION_MAX_ATTEMPTS } from "@/lib/registration";

export const metadata = { title: "Conta · Administração" };

export default async function UserPage({ params }: PageProps<"/admin/utilizadores/[id]">) {
  const viewer = await requirePermission("admin.utilizadores");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [d, institution, origin, scopes] = await Promise.all([
    getUserDetail(viewer, id),
    getInstitutionHeader(viewer),
    siteOrigin(),
    listScopeOptions(viewer),
  ]);
  if (!d) notFound();
  const { user } = d;
  const scope = await scopeName(user);
  const scoped = scope !== null;
  const self = user.id === viewer.userId;
  const isStudent = user.role === "student";
  const suspended = user.status === "suspenso";
  const now = new Date();

  const codeStatus = !d.activation
    ? "Nenhum código emitido."
    : d.activation.usedAt
      ? `Último código usado a ${formatDateTime(d.activation.usedAt)}.`
      : d.activation.revokedAt
        ? "Último código substituído."
        : d.activation.failedAttempts >= ACTIVATION_MAX_ATTEMPTS
          ? "Último código bloqueado após tentativas erradas."
          : d.activation.expiresAt < now
            ? `Último código expirou a ${formatDateTime(d.activation.expiresAt)}.`
            : `Código válido até ${formatDateTime(d.activation.expiresAt)}.`;

  const activity: ActivityEntry[] = d.activity.map((a) => ({
    id: a.id,
    at: a.at,
    actor: a.actor,
    action: a.action,
    summary: a.summary,
    href: null,
    group: "utilizadores",
  }));

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href="/admin/utilizadores">← Utilizadores</TextLink>}
        title={user.fullName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[14px]">{user.email}</span>
            <Pill t="neutral">{ROLE_LABEL[user.role]}</Pill>
            {suspended ? <Pill t="fail">Suspensa</Pill> : d.activated ? <Pill t="pass">Activa</Pill> : <Pill t="warn">Por activar</Pill>}
            {self && <Pill t="rio">A sua conta</Pill>}
            {scope && <Pill t="warn">Âmbito: {scope}</Pill>}
          </span>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {!isStudent && (
            <Card>
              <CardHeader
                title="Papel"
                subtitle={self ? "Não pode alterar o seu próprio papel. Peça a outro administrador." : "Mudar o papel termina as sessões abertas desta pessoa."}
              />
              <ActionForm
                action={changeRoleAction.bind(null, user.id)}
                submitLabel="Guardar papel"
                variant="quiet"
                className="px-5 pb-5"
                footerClassName={self ? "hidden" : "mt-4"}
              >
                <fieldset disabled={self} className="grid gap-2 sm:grid-cols-2">
                  {STAFF_ROLES.map((r) => (
                    <label key={r} className="flex cursor-pointer gap-3 rounded-xl border border-line px-4 py-3 has-[:checked]:border-rio has-[:checked]:bg-rio-soft/50">
                      <input type="radio" name="role" value={r} defaultChecked={user.role === r} className="mt-1 accent-[var(--color-rio)]" />
                      <span>
                        <span className="block text-[14px] font-semibold">{ROLE_LABEL[r]}</span>
                        <span className="block text-[12px] text-ink-3">{ROLE_HINT[r]}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              </ActionForm>
            </Card>
          )}

          {SCOPABLE_ROLES.includes(user.role) && (
            <Card>
              <CardHeader
                title="Âmbito"
                subtitle="Limite esta pessoa a uma faculdade ou a um curso. Dentro dele valida e publica pautas, regista estudantes, define propinas e trata dos pagamentos, conforme as permissões abaixo; o resto da universidade deixa de lhe aparecer."
              />
              <ActionForm action={setScopeAction.bind(null, user.id)} submitLabel="Guardar âmbito" variant="quiet" className="px-5 pb-5" footerClassName="mt-3">
                <label htmlFor="scope" className="sr-only">
                  Âmbito
                </label>
                <ScopeSelect id="scope" options={scopes} defaultValue={scopeValue(user)} />
              </ActionForm>
            </Card>
          )}

          <Card>
            <CardHeader
              title="Permissões"
              subtitle={
                isStudent
                  ? "Os estudantes têm apenas acesso ao seu portal."
                  : self
                    ? "As suas permissões só podem ser alteradas por outro administrador."
                    : "As do papel estão sempre incluídas. Marque as que quer acrescentar a esta pessoa."
              }
            />
            {!isStudent && (
              <ActionForm
                action={setGrantsAction.bind(null, user.id)}
                submitLabel="Guardar permissões"
                variant="quiet"
                className="px-5 pb-5"
                footerClassName={self ? "hidden" : "mt-4"}
              >
                <fieldset disabled={self}>
                  <ul className="divide-y divide-line rounded-xl border border-line">
                    {ALL_PERMISSIONS.map((p) => {
                      const fromRole = ROLE_PERMISSIONS[user.role].includes(p);
                      const grantable = GRANTABLE.includes(p);
                      // Inside an âmbito, university-wide permissions have no effect.
                      const inert = scoped && !SCOPABLE.includes(p);
                      return (
                        <li key={p} className={`flex items-start gap-3 px-4 py-3 ${inert ? "opacity-55" : ""}`}>
                          <input
                            type="checkbox"
                            name="grants"
                            value={p}
                            defaultChecked={fromRole || user.grants.includes(p)}
                            disabled={fromRole || !grantable}
                            className="mt-1 size-4 accent-[var(--color-rio)]"
                            aria-label={PERMISSIONS[p].label}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14px]">{PERMISSIONS[p].label}</span>
                            <span className="block text-[12px] text-ink-3">{PERMISSIONS[p].hint}</span>
                          </span>
                          <span className="shrink-0 pt-0.5">
                            {inert && (fromRole || user.grants.includes(p)) ? (
                              <Pill t="warn">Sem efeito com âmbito</Pill>
                            ) : fromRole ? (
                              <Pill>Do papel</Pill>
                            ) : user.grants.includes(p) ? (
                              <Pill t="rio">Adicional</Pill>
                            ) : !grantable ? (
                              <Pill>Só administrador</Pill>
                            ) : null}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
              </ActionForm>
            )}
          </Card>

          <Card>
            <CardHeader title="Actividade desta conta" />
            {activity.length ? <ActivityList entries={activity} /> : <EmptyState title="Sem actividade registada" />}
          </Card>
        </div>

        <aside className="space-y-6">
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold">Acesso</h2>
            <dl className="mt-3 space-y-2 text-[13px]">
              <Row k="Última entrada" v={d.lastSignIn ? formatDateTime(d.lastSignIn) : "Nunca"} />
              <Row k="Sessões abertas" v={String(d.openSessions)} />
              <Row k="Conta criada" v={formatDate(user.createdAt)} />
            </dl>
            <p className="mt-3 text-[12px] text-ink-3">{codeStatus}</p>
            {!suspended && (
              <div className="mt-4">
                <CodeIssuer
                  action={issueCodeAction.bind(null, user.id)}
                  label={d.activated ? "Repor acesso" : "Gerar novo código"}
                  confirmText={
                    d.activated
                      ? `Gerar um código para ${user.fullName} escolher nova palavra-passe? As sessões abertas terminam quando o usar.`
                      : "Gerar um novo código? O anterior deixa de funcionar."
                  }
                  slip={{
                    institution,
                    origin,
                    student: d.student
                      ? {
                          fullName: user.fullName,
                          studentNumber: d.student.number,
                          email: user.email,
                          course: d.student.course,
                          classCode: d.student.classCode,
                          yearOfStudy: d.student.yearOfStudy,
                        }
                      : null,
                    staff: d.student
                      ? undefined
                      : { fullName: user.fullName, email: user.email, roleLabel: ROLE_LABEL[user.role], staffNumber: d.lecturer?.staffNumber ?? null },
                  }}
                />
              </div>
            )}
          </Card>

          {!self && (
            <Card className="p-5">
              <h2 className="text-[15px] font-semibold">{suspended ? "Conta suspensa" : "Suspender conta"}</h2>
              {suspended ? (
                <ActionForm action={reactivateAction.bind(null, user.id)} submitLabel="Reactivar conta" variant="quiet" className="mt-3">
                  <p className="mb-3 text-[13px] text-ink-2">A pessoa não consegue entrar. Ao reactivar, volta a entrar com a palavra-passe que tinha.</p>
                </ActionForm>
              ) : (
                <ActionForm
                  action={suspendAction.bind(null, user.id)}
                  submitLabel="Suspender"
                  variant="danger"
                  confirm={`Suspender a conta de ${user.fullName}? As sessões abertas terminam já.`}
                  className="mt-3"
                >
                  <p className="mb-3 text-[13px] text-ink-2">Impede a entrada sem apagar nada: notas, pautas e histórico ficam intactos.</p>
                  <label className="mb-3 block">
                    <span className="mb-1.5 block text-[13px] font-semibold text-ink-2">Motivo</span>
                    <input name="reason" className="field" placeholder="Ex.: fim de contrato" />
                  </label>
                </ActionForm>
              )}
            </Card>
          )}

          <Card className="p-5">
            <h2 className="text-[15px] font-semibold">Dados</h2>
            <dl className="mt-3 space-y-2 text-[13px]">
              <Row k="N.º do BI" v={user.biNumber ?? "—"} mono />
              <Row k="Telefone" v={formatPhone(user.phone)} />
              {d.lecturer && (
                <>
                  <Row k="N.º de funcionário" v={d.lecturer.staffNumber} mono />
                  <Row k="Título" v={d.lecturer.academicTitle ?? "—"} />
                  <Row k="Departamento" v={d.lecturer.department ?? "—"} />
                </>
              )}
              {d.student && (
                <>
                  <Row k="N.º de estudante" v={d.student.number} mono />
                  <Row k="Curso" v={d.student.course} />
                </>
              )}
            </dl>
            {d.student && (
              <div className="mt-4">
                <Link href={`/academico/estudantes/${d.student.id}`} className="text-[13px] font-semibold text-rio">
                  Ficha na secretaria →
                </Link>
              </div>
            )}
          </Card>
        </aside>
      </div>
    </>
  );
}

function Row({ k, v, mono }: { k: string; v: string; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-3">{k}</dt>
      <dd className={`text-right font-medium ${mono ? "font-mono" : ""}`}>{v}</dd>
    </div>
  );
}
