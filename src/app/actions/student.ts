"use server";

import { refresh } from "next/cache";
import { requireRole } from "@/lib/auth";
import { markNotificationsRead } from "@/lib/dal/student";

export async function markAllReadAction() {
  const viewer = await requireRole("student", "lecturer", "academic_admin", "institution_admin", "finance");
  await markNotificationsRead(viewer);
  refresh();
}
