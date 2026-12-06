/**
 * Transição de ano: what a student's next matrícula should be, from the
 * disciplinas of the plano curricular up to their current year.
 *
 * - em atraso: sat (a published pauta) and not passed in any época;
 * - por publicar: no published result at all yet (pauta not published, or
 *   the disciplina never taken).
 *
 * A student moves up a year while what they owe stays within the
 * university's rule (*Definições → Matrículas*): at most so many disciplinas
 * em atraso (2 by default), at most so many of their credits (12 by
 * default), or both limits at once. The suggestion is only that: the
 * Secretaria confirms each renewal and may choose another year.
 */

export const DEFAULT_MAX_OWED = 2;
export const DEFAULT_MAX_OWED_CREDITS = 12;
/** The most either limit may be set to. */
export const MAX_OWED_LIMIT = 20;
export const MAX_OWED_CREDITS_LIMIT = 120;

/** What is counted: disciplinas em atraso, their credits, or both (each within its limit). */
export type ProgressionBy = "disciplinas" | "creditos" | "ambos";
export const PROGRESSION_BY: ProgressionBy[] = ["disciplinas", "creditos", "ambos"];
export const PROGRESSION_BY_LABEL: Record<ProgressionBy, string> = {
  disciplinas: "Disciplinas em atraso",
  creditos: "Créditos em atraso",
  ambos: "Disciplinas e créditos em atraso",
};

export type ProgressionRule = { by: ProgressionBy; maxOwed: number; maxCredits: number };

type Settings = { maxOwedToProgress?: number; maxOwedCreditsToProgress?: number; progressionBy?: ProgressionBy } | null | undefined;

export const maxOwedToProgress = (settings: Settings) => settings?.maxOwedToProgress ?? DEFAULT_MAX_OWED;
export const maxOwedCreditsToProgress = (settings: Settings) => settings?.maxOwedCreditsToProgress ?? DEFAULT_MAX_OWED_CREDITS;

/** The university's rule; one never set counts disciplinas, 2 at most. */
export function progressionRule(settings: Settings): ProgressionRule {
  const by = settings?.progressionBy && PROGRESSION_BY.includes(settings.progressionBy) ? settings.progressionBy : "disciplinas";
  return { by, maxOwed: maxOwedToProgress(settings), maxCredits: maxOwedCreditsToProgress(settings) };
}

const countsDisciplinas = (rule: ProgressionRule) => rule.by !== "creditos";
const countsCredits = (rule: ProgressionRule) => rule.by !== "disciplinas";

/** The disciplinas owed and still without a result, with their credits. */
export type Standing = { owed: number; unpublished: number; owedCredits: number; unpublishedCredits: number };

export type Suggestion = {
  /** transita: next year · repete: same year · conclui: everything passed in the last year · rever: results missing, decide by hand */
  kind: "transita" | "repete" | "conclui" | "rever";
  year: number;
  reason: string;
};

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const credits = (count: number) => n(count, "crédito", "créditos");

/** "Transita com até 2 disciplinas em atraso", "… até 12 créditos …", "… até 2 disciplinas e 12 créditos …", or with everything passed. */
export function ruleText(rule: ProgressionRule) {
  const parts = [
    ...(countsDisciplinas(rule) ? [rule.maxOwed === 0 ? null : n(rule.maxOwed, "disciplina", "disciplinas")] : []),
    ...(countsCredits(rule) ? [rule.maxCredits === 0 ? null : credits(rule.maxCredits)] : []),
  ];
  if (parts.some((p) => p === null)) return "Transita só com todas as disciplinas aprovadas";
  return `Transita com até ${parts.join(" e ")} em atraso`;
}

/** Within the limits the rule counts? */
const within = (rule: ProgressionRule, count: number, credit: number) =>
  (!countsDisciplinas(rule) || count <= rule.maxOwed) && (!countsCredits(rule) || credit <= rule.maxCredits);

export function suggestProgression(input: { yearOfStudy: number; durationYears: number; rule: ProgressionRule } & Standing): Suggestion {
  const { yearOfStudy: y, durationYears, rule, owed, unpublished, owedCredits, unpublishedCredits } = input;
  // The credits are said whenever the rule counts them.
  const withCredits = (text: string, c: number) => (countsCredits(rule) ? `${text} (${credits(c)})` : text);
  const owedText = withCredits(n(owed, "disciplina em atraso", "disciplinas em atraso"), owedCredits);
  const pendingText = withCredits(n(unpublished, "disciplina sem nota publicada", "disciplinas sem nota publicada"), unpublishedCredits);

  if (y >= durationYears) {
    if (owed === 0 && unpublished === 0) {
      return { kind: "conclui", year: y, reason: "Todas as disciplinas do plano aprovadas: registe a conclusão do curso na ficha." };
    }
    if (owed > 0) return { kind: "repete", year: y, reason: `Último ano, com ${owedText}.` };
    return { kind: "rever", year: y, reason: `Último ano, com ${pendingText}: confirme antes de renovar.` };
  }
  if (!within(rule, owed, owedCredits)) {
    const limit = [
      ...(countsDisciplinas(rule) ? [rule.by === "ambos" ? n(rule.maxOwed, "disciplina", "disciplinas") : String(rule.maxOwed)] : []),
      ...(countsCredits(rule) ? [credits(rule.maxCredits)] : []),
    ].join(" e ");
    return { kind: "repete", year: y, reason: `${owedText}; transita com ${limit} no máximo.` };
  }
  if (!within(rule, owed + unpublished, owedCredits + unpublishedCredits)) {
    return { kind: "rever", year: y + 1, reason: `${owed ? `${owedText} e ` : ""}${pendingText}: confirme antes de renovar.` };
  }
  return { kind: "transita", year: y + 1, reason: owed ? `Transita com ${owedText}.` : "Todas as disciplinas aprovadas." };
}

export const SUGGESTION_LABEL: Record<Suggestion["kind"], string> = {
  transita: "Transita",
  repete: "Repete o ano",
  conclui: "Pode concluir",
  rever: "A confirmar",
};
