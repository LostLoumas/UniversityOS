import type { ReactNode } from "react";
import { Segmented } from "@/components/ui";
import { ActionForm } from "@/components/action-form";
import { removeItemAction } from "@/app/actions/structure";
import type { RemovableKind } from "@/lib/dal/structure";

export function StructureTabs({ active }: { active: "organizacao" | "calendario" | "turmas" }) {
  return (
    <Segmented
      active={active}
      items={[
        { key: "organizacao", label: "Faculdades e cursos", href: "/admin/estrutura" },
        { key: "calendario", label: "Calendário", href: "/admin/estrutura/calendario" },
        { key: "turmas", label: "Turmas e docentes", href: "/admin/estrutura/turmas" },
      ]}
    />
  );
}

/** A collapsed panel holding a form ("Editar", "Novo curso"…). */
export function Disclosure({ summary, children, className = "" }: { summary: ReactNode; children: ReactNode; className?: string }) {
  return (
    <details className={`group ${className}`}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-rio hover:text-rio-deep [&::-webkit-details-marker]:hidden">
        {summary}
      </summary>
      <div className="mt-3 rounded-xl border border-line bg-canvas/50 p-4">{children}</div>
    </details>
  );
}

export function RemoveButton({ kind, id, name }: { kind: RemovableKind; id: string; name: string }) {
  return (
    <ActionForm
      action={removeItemAction.bind(null, kind, id)}
      submitLabel="Remover"
      pendingLabel="A remover…"
      variant="danger"
      confirm={`Remover ${name}? Só é possível se ainda não estiver a ser usado.`}
      className="mt-3 border-t border-line pt-3"
    />
  );
}

export const STRUCTURE_LABELS = {
  code: "Código",
  name: "Nome",
  facultyId: "Faculdade",
  departmentId: "Departamento",
  degree: "Grau",
  durationYears: "Duração",
  yearOfStudy: "Ano",
  semesterNumber: "Semestre",
  credits: "Créditos",
  workloadHours: "Carga horária",
  startsOn: "Início",
  endsOn: "Fim",
  number: "Semestre",
  courseId: "Curso",
  academicYearId: "Ano lectivo",
  regime: "Regime",
  shift: "Turno",
};

export const SHIFT_LABEL = { manha: "Manhã", tarde: "Tarde", noite: "Noite" } as const;
