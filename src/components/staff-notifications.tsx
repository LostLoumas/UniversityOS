import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { getNotifications } from "@/lib/dal/student";
import { AREA_BASE, homeArea, mayEnterArea, type StaffArea } from "@/lib/staff-areas";
import { NotificationList } from "./notification-list";

/**
 * A staff member's own notifications, shown inside whichever area they are
 * working in. Someone with no pages in this area is sent to the same list in
 * their own area.
 */
export async function StaffNotifications({ area }: { area: StaffArea }) {
  const viewer = await requireRole("lecturer", "academic_admin", "institution_admin", "finance");
  if (!mayEnterArea(viewer, area)) {
    const home = homeArea(viewer);
    redirect(home && home !== area ? `${AREA_BASE[home]}/notificacoes` : "/");
  }
  const items = await getNotifications(viewer);
  return <NotificationList items={items} eyebrow="Avisos" />;
}
