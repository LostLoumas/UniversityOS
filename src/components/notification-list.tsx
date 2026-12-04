import Link from "next/link";
import { Bell, ClipboardCheck, FileText, GraduationCap, Wallet } from "lucide-react";
import { markAllReadAction } from "@/app/actions/student";
import { Card, EmptyState, PageHeader } from "@/components/ui";
import { formatDateTime } from "@/lib/locale";

const ICON = { notas: GraduationCap, financeiro: Wallet, academico: Bell, documentos: FileText, presencas: ClipboardCheck } as const;

export type NotificationItem = {
  id: string;
  kind: keyof typeof ICON;
  title: string;
  body: string;
  href: string | null;
  readAt: Date | null;
  createdAt: Date;
};

/** A person's notifications, newest first, with a button to mark them all read. Shared by students and staff. */
export function NotificationList({ items, eyebrow }: { items: NotificationItem[]; eyebrow: string }) {
  const unread = items.filter((n) => !n.readAt).length;
  return (
    <>
      <PageHeader
        eyebrow={eyebrow}
        title="Notificações"
        description={unread ? `${unread} por ler` : "Está tudo lido."}
        actions={
          unread > 0 && (
            <form action={markAllReadAction}>
              <button className="btn btn-quiet">Marcar todas como lidas</button>
            </form>
          )
        }
      />
      <Card>
        {items.length === 0 ? (
          <EmptyState title="Sem notificações" />
        ) : (
          <ul className="divide-y divide-line" aria-label="Notificações">
            {items.map((n) => {
              const Icon = ICON[n.kind];
              const inner = (
                <>
                  <span
                    className={`grid size-10 shrink-0 place-items-center rounded-full ${
                      n.readAt ? "bg-sunken text-ink-3" : "bg-rio-soft text-rio"
                    }`}
                  >
                    <Icon className="size-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-3">
                      <span className={`text-[15px] ${n.readAt ? "font-medium text-ink-2" : "font-semibold text-ink"}`}>{n.title}</span>
                      {!n.readAt && <span className="mt-2 size-2 shrink-0 rounded-full bg-rio" aria-label="Não lida" />}
                    </span>
                    <span className="mt-0.5 block text-[14px] text-ink-2">{n.body}</span>
                    <span className="mt-1 block text-[12px] text-ink-3">{formatDateTime(n.createdAt)}</span>
                  </span>
                </>
              );
              return (
                <li key={n.id}>
                  {n.href ? (
                    <Link href={n.href} className="flex gap-4 px-5 py-4 transition-colors hover:bg-canvas/60">
                      {inner}
                    </Link>
                  ) : (
                    <div className="flex gap-4 px-5 py-4">{inner}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
