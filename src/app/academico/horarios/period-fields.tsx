"use client";

import { useState } from "react";
import { FormField } from "@/components/form-field";
import { WEEKDAYS } from "@/lib/locale";
import { TEACHING_DAYS } from "@/lib/timetable";

export type SemesterChoice = { id: string; label: string; academicYear: string; isCurrent: boolean };

/**
 * When a docente can't teach: every week (in every semester, or one), or a
 * single date. The day of the week gives way to a date for a single day.
 */
export function PeriodFields({
  semesters,
  dayClassName,
  noteClassName,
  semesterClassName,
}: {
  semesters: SemesterChoice[];
  dayClassName?: string;
  noteClassName?: string;
  semesterClassName?: string;
}) {
  const [when, setWhen] = useState("");
  const oneDay = when === "dia";
  return (
    <>
      <FormField label="Quando" className={semesterClassName}>
        <select name="semesterId" value={when} onChange={(e) => setWhen(e.target.value)} className="field">
          <option value="">Todas as semanas, todos os semestres</option>
          {semesters.map((x) => (
            <option key={x.id} value={x.id}>
              Todas as semanas, só no {x.label.charAt(0).toLowerCase() + x.label.slice(1)} de {x.academicYear}
              {x.isCurrent ? " (em curso)" : ""}
            </option>
          ))}
          <option value="dia">Só numa data</option>
        </select>
      </FormField>
      {oneDay ? (
        <FormField label="Data" className={dayClassName}>
          <input name="onDate" type="date" required className="field" />
        </FormField>
      ) : (
        <FormField label="Dia" className={dayClassName}>
          <select name="weekday" required defaultValue={1} className="field">
            {TEACHING_DAYS.map((d) => (
              <option key={d} value={d}>
                {WEEKDAYS[d]}
              </option>
            ))}
          </select>
        </FormField>
      )}
      <FormField label="Das">
        <input name="startsAt" type="time" required defaultValue="08:00" className="field" />
      </FormField>
      <FormField label="Às">
        <input name="endsAt" type="time" required defaultValue="12:00" className="field" />
      </FormField>
      <FormField label="Motivo" required={false} className={noteClassName}>
        <input name="note" maxLength={120} placeholder={oneDay ? "Ex.: júri de mestrado" : "Ex.: aulas noutra instituição"} className="field" />
      </FormField>
      {oneDay && (
        <label className={`flex items-start gap-2.5 text-[14px] ${noteClassName ?? ""}`}>
          <input type="checkbox" name="cancelLessons" defaultChecked className="mt-1 size-4 accent-rio" />
          <span>
            Cancelar as aulas desse período e avisar os estudantes
            <span className="block text-[12px] text-ink-3">O motivo acima segue no aviso. Aulas já com presenças ficam como estão.</span>
          </span>
        </label>
      )}
    </>
  );
}
