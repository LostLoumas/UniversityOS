"use server";

import { ALL_PORTALS, revalidatePortals } from "@/lib/revalidate";
import { redirect } from "next/navigation";
import { requirePermission } from "@/lib/auth";
import {
  assignLecturer,
  createAcademicYear,
  createClassGroup,
  generateOfferings,
  removeItem,
  saveCourse,
  saveDepartment,
  saveDiscipline,
  saveFaculty,
  saveSemester,
  setCurrentSemester,
  StructureError,
  type RemovableKind,
} from "@/lib/dal/structure";
import type { FormState } from "@/lib/form-state";

const str = (form: FormData, k: string) => String(form.get(k) ?? "");
const num = (form: FormData, k: string) => Number(str(form, k));
const optId = (form: FormData) => str(form, "id") || undefined;

async function run(fn: () => Promise<unknown>, ok: string | ((r: unknown) => string)): Promise<FormState> {
  let result: unknown;
  try {
    result = await fn();
  } catch (e) {
    if (e instanceof StructureError) return { error: e.message, fieldErrors: e.fieldErrors, at: Date.now() };
    throw e;
  }
  // Structure feeds every portal (turmas, pautas, current semester), but no public page.
  revalidatePortals(ALL_PORTALS);
  return { ok: typeof ok === "string" ? ok : ok(result), at: Date.now() };
}

async function viewer() {
  return requirePermission("admin.estrutura");
}

export async function saveFacultyAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(() => saveFaculty(v, { id: optId(form), code: str(form, "code"), name: str(form, "name") }), "Faculdade guardada.");
}

export async function saveDepartmentAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(
    () => saveDepartment(v, { id: optId(form), facultyId: str(form, "facultyId"), code: str(form, "code"), name: str(form, "name") }),
    "Departamento guardado.",
  );
}

export async function saveCourseAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(
    () =>
      saveCourse(v, {
        id: optId(form),
        departmentId: str(form, "departmentId"),
        code: str(form, "code"),
        name: str(form, "name"),
        degree: str(form, "degree"),
        durationYears: num(form, "durationYears"),
      }),
    "Curso guardado.",
  );
}

export async function saveDisciplineAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(
    () =>
      saveDiscipline(v, {
        id: optId(form),
        courseId: str(form, "courseId"),
        code: str(form, "code"),
        name: str(form, "name"),
        yearOfStudy: num(form, "yearOfStudy"),
        semesterNumber: num(form, "semesterNumber"),
        credits: num(form, "credits"),
        workloadHours: num(form, "workloadHours"),
      }),
    "Disciplina guardada.",
  );
}

export async function createYearAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(() => createAcademicYear(v, { startsOn: str(form, "startsOn"), endsOn: str(form, "endsOn") }), "Ano lectivo criado.");
}

export async function saveSemesterAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(
    () =>
      saveSemester(v, {
        id: optId(form),
        academicYearId: str(form, "academicYearId"),
        number: num(form, "number"),
        startsOn: str(form, "startsOn"),
        endsOn: str(form, "endsOn"),
      }),
    "Semestre guardado.",
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function setCurrentSemesterAction(semesterId: string, _: FormState): Promise<FormState> {
  const v = await viewer();
  return run(() => setCurrentSemester(v, semesterId), "Período actual alterado.");
}

export async function createClassGroupAction(_: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  return run(
    () =>
      createClassGroup(v, {
        courseId: str(form, "courseId"),
        academicYearId: str(form, "academicYearId"),
        yearOfStudy: num(form, "yearOfStudy"),
        code: str(form, "code"),
        regime: str(form, "regime"),
        shift: str(form, "shift"),
      }),
    "Turma criada.",
  );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function generateOfferingsAction(classGroupId: string, _: FormState): Promise<FormState> {
  const v = await viewer();
  return run(
    () => generateOfferings(v, classGroupId),
    (n) => (n === 0 ? "Todas as disciplinas do plano já estão abertas." : `${n} disciplinas abertas, com pauta e estudantes inscritos.`),
  );
}

export async function assignLecturerAction(offeringId: string, _: FormState, form: FormData): Promise<FormState> {
  const v = await viewer();
  const lecturerId = str(form, "lecturerId") || null;
  return run(() => assignLecturer(v, offeringId, lecturerId), lecturerId ? "Docente atribuído." : "Docente retirado.");
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- bound id first, then the unused previous state
export async function removeItemAction(kind: RemovableKind, id: string, _: FormState): Promise<FormState> {
  const v = await viewer();
  const result = await run(() => removeItem(v, kind, id), "Removido.");
  // The turma page itself is gone: go back to the list.
  if (result.ok && kind === "turma") redirect("/admin/estrutura/turmas");
  return result;
}
