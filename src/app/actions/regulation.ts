"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { requireRole } from "@/lib/auth";
import { validateRules, type GradingRules } from "@/lib/grading";

export type RegulationState = { ok?: string; errors?: string[] };

const num = z.coerce.number();
const optionalNum = z.preprocess(
  (v) => (typeof v === "string" ? v.trim().replace(",", ".") : v),
  z.union([z.literal("").transform(() => null), z.coerce.number()]),
);

const Form = z.object({
  schemeId: z.uuid(),
  name: z.string().trim().min(3),
  scaleMin: num,
  scaleMax: num,
  passMark: num,
  continuousWeight: z.coerce.number().int(),
  examAdmissionMin: optionalNum,
  exemptionMin: optionalNum,
  examMin: optionalNum,
  rounding: z.enum(["half_up", "floor", "none"]),
  decimals: z.coerce.number().int(),
});

export async function saveRegulationAction(_: RegulationState, form: FormData): Promise<RegulationState> {
  const viewer = await requireRole("academic_admin", "institution_admin");
  const parsed = Form.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { errors: ["Verifique os valores introduzidos."] };
  const { schemeId, name, ...rest } = parsed.data;
  const rules: GradingRules = { ...rest, examWeight: 100 - rest.continuousWeight };
  const errors = validateRules(rules);
  if (rules.continuousWeight < 0 || rules.continuousWeight > 100) errors.push("O peso deve estar entre 0 e 100%.");
  if (errors.length) return { errors };

  const db = await getDb();
  const updated = await db
    .update(schema.gradingSchemes)
    .set({ name, ...rules })
    .where(and(eq(schema.gradingSchemes.id, schemeId), eq(schema.gradingSchemes.tenantId, viewer.tenantId)))
    .returning({ id: schema.gradingSchemes.id });
  if (!updated.length) return { errors: ["Regulamento não encontrado."] };

  revalidatePath("/", "layout");
  return { ok: "Regulamento guardado. Aplica-se às pautas ainda não validadas." };
}
