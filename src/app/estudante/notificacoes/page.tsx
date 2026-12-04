import { requireRole } from "@/lib/auth";
import { getNotifications } from "@/lib/dal/student";
import { NotificationList } from "@/components/notification-list";

export const metadata = { title: "Notificações" };

export default async function NotificacoesPage() {
  const viewer = await requireRole("student");
  const items = await getNotifications(viewer);
  return <NotificationList items={items} eyebrow="Avisos" />;
}
