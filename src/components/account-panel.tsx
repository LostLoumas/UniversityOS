import { changeOwnPasswordAction, endOtherSessionsAction } from "@/app/actions/account";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, CardHeader } from "@/components/ui";
import { IDLE_HOURS } from "@/lib/auth";
import { MIN_PASSWORD_LENGTH } from "@/lib/registration";

const LABELS = { current: "Palavra-passe actual", next: "Nova palavra-passe", confirm: "Repita a nova" };

/**
 * Changing one's own password and signing out other devices. Shared by every
 * role: students on their profile, staff on their area's account page.
 */
export function AccountSecurity({ sessions, student = false }: { sessions: number; student?: boolean }) {
  const idle = student ? IDLE_HOURS.student : IDLE_HOURS.staff;
  return (
    <>
      <Card>
        <CardHeader
          title="Alterar palavra-passe"
          subtitle="As sessões abertas noutros dispositivos terminam; neste continua com sessão iniciada."
        />
        <ActionForm
          action={changeOwnPasswordAction}
          submitLabel="Alterar palavra-passe"
          pendingLabel="A alterar…"
          resetOnSuccess
          fieldLabels={LABELS}
          className="grid gap-4 px-5 pb-5"
        >
          <FormField label={LABELS.current}>
            <input name="current" type="password" required autoComplete="current-password" className="field" />
          </FormField>
          <FormField
            label={LABELS.next}
            hint={`Pelo menos ${MIN_PASSWORD_LENGTH} caracteres.${student ? " Não use o BI nem o n.º de estudante." : ""}`}
          >
            <input name="next" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className="field" />
          </FormField>
          <FormField label={LABELS.confirm}>
            <input name="confirm" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" className="field" />
          </FormField>
        </ActionForm>
      </Card>
      <Card>
        <CardHeader
          title="Sessões"
          subtitle={`${sessions === 1 ? "Tem sessão iniciada só neste dispositivo" : `Tem sessão iniciada em ${sessions} dispositivos ou navegadores`}. Uma sessão termina ao fim de 7 dias, ou de ${idle} horas sem uso.`}
        />
        <ActionForm
          action={endOtherSessionsAction}
          submitLabel="Terminar as outras sessões"
          pendingLabel="A terminar…"
          variant="quiet"
          confirm="Terminar a sessão em todos os outros dispositivos?"
          className="px-5 pb-5"
        />
      </Card>
    </>
  );
}
