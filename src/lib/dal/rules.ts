import "server-only";
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db";
import { schema } from "@/db";
import { DEFAULT_RULES, type GradingRules } from "@/lib/grading";

type SchemeRow = typeof schema.gradingSchemes.$inferSelect;

export function rulesFromScheme(s: SchemeRow): GradingRules {
  return {
    scaleMin: s.scaleMin,
    scaleMax: s.scaleMax,
    passMark: s.passMark,
    continuousWeight: s.continuousWeight,
    examWeight: s.examWeight,
    examAdmissionMin: s.examAdmissionMin,
    exemptionMin: s.exemptionMin,
    examMin: s.examMin,
    rounding: s.rounding,
    decimals: s.decimals,
    resitRule: s.resitRule,
  };
}

/**
 * Resolve which regulation applies to an offering:
 * disciplina → curso → regulamento por omissão da universidade.
 */
export async function resolveScheme(db: DB, tenantId: string, offeringId: string) {
  const [row] = await db
    .select({
      disciplineScheme: schema.disciplines.gradingSchemeId,
      courseScheme: schema.courses.gradingSchemeId,
    })
    .from(schema.offerings)
    .innerJoin(schema.disciplines, eq(schema.disciplines.id, schema.offerings.disciplineId))
    .innerJoin(schema.courses, eq(schema.courses.id, schema.disciplines.courseId))
    .where(and(eq(schema.offerings.id, offeringId), eq(schema.offerings.tenantId, tenantId)));

  const schemeId = row?.disciplineScheme ?? row?.courseScheme;
  const [scheme] = await db
    .select()
    .from(schema.gradingSchemes)
    .where(
      and(
        eq(schema.gradingSchemes.tenantId, tenantId),
        schemeId
          ? eq(schema.gradingSchemes.id, schemeId)
          : eq(schema.gradingSchemes.isDefault, true),
      ),
    )
    .limit(1);
  return scheme
    ? { id: scheme.id, name: scheme.name, rules: rulesFromScheme(scheme) }
    : { id: null, name: "Regulamento geral", rules: DEFAULT_RULES };
}

export async function getDefaultScheme(db: DB, tenantId: string) {
  const [scheme] = await db
    .select()
    .from(schema.gradingSchemes)
    .where(and(eq(schema.gradingSchemes.tenantId, tenantId), eq(schema.gradingSchemes.isDefault, true)))
    .limit(1);
  return scheme ?? null;
}

type SheetRulesSource = {
  status: (typeof schema.gradeSheets.$inferSelect)["status"];
  gradingSchemeId: string | null;
  rulesSnapshot: { name: string; rules: GradingRules } | null;
};

/**
 * The rules a pauta is judged by. Once validated, the ones frozen on it then:
 * editing the regulation afterwards changes nothing in a validated or published
 * pauta. Before that, the regulation in force.
 */
export async function sheetScheme(db: DB, tenantId: string, offeringId: string, sheet: SheetRulesSource) {
  if ((sheet.status === "validada" || sheet.status === "publicada") && sheet.rulesSnapshot) {
    return { id: sheet.gradingSchemeId, name: sheet.rulesSnapshot.name, rules: sheet.rulesSnapshot.rules, frozen: true };
  }
  return { ...(await resolveScheme(db, tenantId, offeringId)), frozen: false };
}
