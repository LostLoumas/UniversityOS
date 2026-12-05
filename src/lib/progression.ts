/**
 * Transição de ano: what a student's next matrícula should be, from the
 * disciplinas of the plano curricular up to their current year.
 *
 * - em atraso: sat (a published pauta) and not passed in any época;
 * - por publicar: no published result at all yet (pauta not published, or
 *   the disciplina never taken).
 *
 * A student moves up a year with at most `maxOwed` disciplinas em atraso
 * (a setting, 2 by default). The suggestion is only that: the Secretaria
 * confirms each renewal and may choose another year.
 */

export const DEFAULT_MAX_OWED = 2;

export const maxOwedToProgress = (settings: { maxOwedToProgress?: number } | null | undefined) =>
  settings?.maxOwedToProgress ?? DEFAULT_MAX_OWED;

export type Standing = { owed: number; unpublished: number };

export type Suggestion = {
  /** transita: next year · repete: same year · conclui: everything passed in the last year · rever: results missing, decide by hand */
  kind: "transita" | "repete" | "conclui" | "rever";
  year: number;
  reason: string;
};

const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function suggestProgression(input: { yearOfStudy: number; durationYears: number; maxOwed: number } & Standing): Suggestion {
  const { yearOfStudy: y, durationYears, maxOwed, owed, unpublished } = input;
  const owedText = n(owed, "disciplina em atraso", "disciplinas em atraso");
  const pendingText = n(unpublished, "disciplina sem nota publicada", "disciplinas sem nota publicada");

  if (y >= durationYears) {
    if (owed === 0 && unpublished === 0) {
      return { kind: "conclui", year: y, reason: "Todas as disciplinas do plano aprovadas: registe a conclusão do curso na ficha." };
    }
    if (owed > 0) return { kind: "repete", year: y, reason: `Último ano, com ${owedText}.` };
    return { kind: "rever", year: y, reason: `Último ano, com ${pendingText}: confirme antes de renovar.` };
  }
  if (owed > maxOwed) {
    return { kind: "repete", year: y, reason: `${owedText}; transita com ${maxOwed} no máximo.` };
  }
  if (owed + unpublished > maxOwed) {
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
