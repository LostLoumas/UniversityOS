import type { GradingRules } from "@/lib/grading";

/** One line describing a regulation, e.g. "40% avaliação + 60% exame · aprovação com 10 · recurso: só o exame". */
export function rulesSummary(r: GradingRules) {
  const parts = [`${r.continuousWeight}% avaliação + ${r.examWeight}% exame`, `aprovação com ${r.passMark}`];
  if (r.exemptionMin !== null) parts.push(`dispensa com ${r.exemptionMin}`);
  if (r.examAdmissionMin !== null) parts.push(`admissão a exame com ${r.examAdmissionMin}`);
  if (r.examMin !== null) parts.push(`mínimo de ${r.examMin} no exame`);
  parts.push(r.resitRule === "ponderada" ? "recurso entra na média" : "recurso: só o exame");
  return parts.join(" · ");
}
