import "server-only";
import { revalidatePath } from "next/cache";

/** The signed-in portals, each a layout of its own. */
export type Portal = "estudante" | "docente" | "academico" | "tesouraria" | "admin";

/**
 * Refresh the cached pages of the portals a change shows in, rather than the
 * whole site: the sign-in, activation and public pages are left alone unless
 * named in `also`.
 */
export function revalidatePortals(portals: readonly Portal[], also: readonly string[] = []) {
  for (const p of portals) revalidatePath(`/${p}`, "layout");
  for (const path of also) revalidatePath(path, "layout");
}

export const ALL_PORTALS: readonly Portal[] = ["estudante", "docente", "academico", "tesouraria", "admin"];
