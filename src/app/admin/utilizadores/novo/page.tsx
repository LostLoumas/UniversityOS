import { requirePermission } from "@/lib/auth";
import { getEmailDomain, listDepartments, listScopeOptions } from "@/lib/dal/admin";
import { getInstitutionHeader } from "@/lib/dal/registration";
import { siteOrigin } from "@/lib/origin";
import { PageHeader, TextLink } from "@/components/ui";
import { NewStaff } from "./staff-form";

export const metadata = { title: "Novo utilizador · Administração" };

export default async function NewUserPage() {
  const viewer = await requirePermission("admin.utilizadores");
  const [domain, departments, scopes, header, origin] = await Promise.all([
    getEmailDomain(viewer),
    listDepartments(viewer),
    listScopeOptions(viewer),
    getInstitutionHeader(viewer),
    siteOrigin(),
  ]);

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href="/admin/utilizadores">← Utilizadores</TextLink>}
        title="Novo utilizador"
        description="Para docentes, secretaria, tesouraria e administradores. A pessoa recebe um código e escolhe a própria palavra-passe; a administração nunca a conhece."
      />
      <NewStaff domain={domain} departments={departments} scopes={scopes} institution={header} origin={origin} />
    </>
  );
}
