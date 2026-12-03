import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { getInstitutionHeader, getRegistrationContext, listFeePlans } from "@/lib/dal/registration";
import { siteOrigin } from "@/lib/origin";
import { PageHeader, TextLink } from "@/components/ui";
import { RegisterStudent } from "./student-form";

export const metadata = { title: "Registar estudante" };

export default async function NewStudentPage() {
  const viewer = await requireRole("academic_admin", "institution_admin");
  const [ctx, plans, institution, origin] = await Promise.all([
    getRegistrationContext(viewer),
    listFeePlans(viewer),
    getInstitutionHeader(viewer),
    siteOrigin(),
  ]);
  const planByCourse = new Map(plans.rows.map((r) => [r.courseId, r.plan]));

  return (
    <>
      <PageHeader
        eyebrow={<TextLink href="/academico/estudantes">← Estudantes</TextLink>}
        title="Registar estudante"
        description="Cria a matrícula, o email institucional e um código para o estudante activar a conta. Para registar muitos de uma vez, importe uma folha de cálculo."
        actions={
          <Link href="/academico/estudantes/importar" className="btn btn-quiet">
            Importar folha
          </Link>
        }
      />
      <RegisterStudent
        institution={institution}
        origin={origin}
        ctx={{
          currentYear: ctx.currentYear,
          academicYear: ctx.academicYear,
          classGroups: ctx.classGroups.map(({ code, courseId, yearOfStudy, regime }) => ({ code, courseId, yearOfStudy, regime })),
          courses: ctx.courses.map((c) => {
            const p = planByCourse.get(c.id);
            return { ...c, plan: p ? { enrollment: p.enrollmentFeeCents, monthly: p.monthlyFeeCents } : null };
          }),
        }}
      />
    </>
  );
}
