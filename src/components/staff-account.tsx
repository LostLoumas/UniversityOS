import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { getOwnAccount } from "@/lib/dal/account";
import { AREA_BASE, homeArea, mayEnterArea, type StaffArea } from "@/lib/staff-areas";
import { Card, CardHeader, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/locale";
import { AccountSecurity } from "./account-panel";

/** A staff member's own account, inside whichever area they are working in. */
export async function StaffAccount({ area }: { area: StaffArea }) {
  const viewer = await requireRole("lecturer", "academic_admin", "institution_admin", "finance");
  if (!mayEnterArea(viewer, area)) {
    const home = homeArea(viewer);
    redirect(home && home !== area ? `${AREA_BASE[home]}/conta` : "/");
  }
  const a = await getOwnAccount(viewer);
  return (
    <>
      <PageHeader eyebrow="Conta" title={a.fullName} description={a.email} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="A sua conta" subtitle="Para corrigir o nome ou o email, fale com a administração." />
          <dl className="divide-y divide-line">
            {[
              ["Função", a.roleLabel],
              ["Âmbito", a.scope ?? "Toda a universidade"],
              ["Email", a.email],
              ["Conta criada", formatDate(a.createdAt)],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[120px_1fr] gap-4 px-5 py-3 text-[14px]">
                <dt className="text-ink-3">{k}</dt>
                <dd className="text-ink">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <div className="grid gap-4">
          <AccountSecurity sessions={a.sessions} />
        </div>
      </div>
    </>
  );
}
