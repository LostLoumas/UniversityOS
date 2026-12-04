"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { revalidatePortals } from "@/lib/revalidate";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import type { FormState } from "@/lib/form-state";
import type { GradingRules } from "@/lib/grading";
import {
  assignRegulation,
  createRegulation,
  deleteRegulation,
  RegulationError,
  saveRegulation,
} from "@/lib/dal/regulations";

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
  resitRule: z.enum(["exame", "ponderada"]),
});

/** Grades are computed with the regulation wherever they are shown: the staff areas and the student's own pages. */
function refreshGrades() {
  revalidatePortals(["academico", "docente", "estudante"]);
}

export async function saveRegulationAction(_: RegulationState, form: FormData): Promise<RegulationState> {
  const viewer = await requirePermission("regulamento.editar");
  const parsed = Form.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { errors: ["Verifique os valores introduzidos."] };
  const { schemeId, name, ...rest } = parsed.data;
  const rules: GradingRules = { ...rest, examWeight: 100 - rest.continuousWeight };
  try {
    const errors = await saveRegulation(viewer, schemeId, name, rules);
    if (errors.length) return { errors };
  } catch (e) {
    if (e instanceof RegulationError) return { errors: [e.message] };
    throw e;
  }
  refreshGrades();
  return { ok: "Regulamento guardado. Aplica-se às pautas ainda não validadas." };
}

export async function createRegulationAction(_: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("regulamento.editar");
  let id: string;
  try {
    id = await createRegulation(viewer, String(form.get("nome") ?? ""));
  } catch (e) {
    if (e instanceof RegulationError) return { fieldErrors: { nome: e.message }, at: Date.now() };
    throw e;
  }
  revalidatePath("/academico/regulamento");
  redirect(`/academico/regulamento/${id}?feito=criado`);
}

export async function assignRegulationAction(id: string, _: FormState, form: FormData): Promise<FormState> {
  const viewer = await requirePermission("regulamento.editar");
  try {
    await assignRegulation(viewer, id, form.getAll("curso").map(String), form.getAll("disciplina").map(String));
  } catch (e) {
    if (e instanceof RegulationError) return { error: e.message, at: Date.now() };
    throw e;
  }
  refreshGrades();
  return { ok: "Guardado. As pautas ainda não validadas destes cursos e disciplinas passam a seguir este regulamento.", at: Date.now() };
}

export async function deleteRegulationAction(id: string): Promise<FormState> {
  const viewer = await requirePermission("regulamento.editar");
  try {
    await deleteRegulation(viewer, id);
  } catch (e) {
    if (e instanceof RegulationError) return { error: e.message, at: Date.now() };
    throw e;
  }
  revalidatePath("/academico/regulamento");
  redirect("/academico/regulamento?feito=apagado");
}
