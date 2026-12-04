import { academicHomeFor, adminHomeFor, homeFor, tesourariaHomeFor, type PermissionSubject } from "@/lib/permissions";

/** The staff areas, each with its own header and pages. */
export type StaffArea = "docente" | "academico" | "tesouraria" | "admin";

export const AREA_BASE: Record<StaffArea, string> = {
  docente: "/docente",
  academico: "/academico",
  tesouraria: "/tesouraria",
  admin: "/admin",
};

/** Whether this person has at least one page in the area. */
export function mayEnterArea(subject: PermissionSubject, area: StaffArea): boolean {
  switch (area) {
    case "docente":
      return subject.role === "lecturer";
    case "academico":
      return academicHomeFor(subject) !== null;
    case "tesouraria":
      return tesourariaHomeFor(subject) !== null;
    case "admin":
      return adminHomeFor(subject) !== null;
  }
}

/** The area someone lands in after signing in. */
export function homeArea(subject: PermissionSubject): StaffArea | null {
  const base = "/" + homeFor(subject).split("/")[1];
  return (Object.entries(AREA_BASE) as [StaffArea, string][]).find(([, b]) => b === base)?.[0] ?? null;
}
