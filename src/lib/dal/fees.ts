import "server-only";
import { and, eq, gte, inArray, isNull, lt, lte, ne, sql } from "drizzle-orm";
import { getDb, schema as s, type DB } from "@/db";
import { formatDate, formatKz, todayInLuanda } from "@/lib/locale";

/**
 * Payment reminders and late fees (multas), driven by the university settings:
 *
 * - paymentReminderDays: a student gets one portal notice per open payment
 *   when it falls due within that many days (0 = off).
 * - lateFeePercent + lateFeeFrom: a propina still unpaid after its due date
 *   gets one "Multa por atraso" charge of that percent of what is still owed.
 *   Only propinas due on or after lateFeeFrom are fined, so switching the
 *   rule on never fines old debts at once (no date = off).
 *
 * `applyFeeRules` is idempotent and safe to run concurrently: reminders are
 * claimed with a conditional update, and a unique index allows one late fee
 * per propina. It runs when a student opens the portal, and daily for every
 * student from the scheduled task at /api/tarefas/propinas.
 */

const OPEN = ["pendente", "parcial"] as const;

export function addDays(isoDate: string, days: number) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Late fee for an amount owed, rounded to whole kwanzas. */
export function lateFeeCents(outstandingCents: number, percent: number) {
  return Math.round((outstandingCents * percent) / 100 / 100) * 100;
}

type Options = { studentId?: string; today?: string };

export async function applyFeeRules(tenantId: string, opts: Options = {}, conn?: DB) {
  const db = conn ?? (await getDb());
  const [inst] = await db.select({ settings: s.institutions.settings }).from(s.institutions).where(eq(s.institutions.id, tenantId));
  if (!inst) return { reminders: 0, lateFees: 0 };
  const today = opts.today ?? todayInLuanda();
  const { paymentReminderDays: days, lateFeePercent: percent, lateFeeFrom } = inst.settings;

  // "invoices"."id" spelled out: Drizzle writes a bare "id" here, which inside
  // the subquery would mean the payment's own id and count nothing as paid.
  const paid = sql<number>`coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = "invoices"."id" and p.status = 'valida'), 0)::bigint`.mapWith(Number);
  const base = [
    eq(s.invoices.tenantId, tenantId),
    inArray(s.invoices.status, [...OPEN]),
    opts.studentId ? eq(s.invoices.studentId, opts.studentId) : undefined,
    // Only students still studying: a suspended, annulled or finished matrícula gets no reminders or late fees.
    sql`exists (select 1 from students st where st.id = ${s.invoices.studentId} and st.status in ('matriculado', 'inscrito'))`,
  ];

  /* Reminders */
  let reminders = 0;
  if (days > 0) {
    const due = await db
      .select({ id: s.invoices.id })
      .from(s.invoices)
      .where(
        and(
          ...base,
          ne(s.invoices.kind, "multa"),
          isNull(s.invoices.reminderSentAt),
          gte(s.invoices.dueDate, today),
          lte(s.invoices.dueDate, addDays(today, days)),
        ),
      );
    if (due.length) {
      // Claim them: a concurrent run gets nothing back for the same invoices.
      const claimed = await db
        .update(s.invoices)
        .set({ reminderSentAt: new Date() })
        .where(and(inArray(s.invoices.id, due.map((d) => d.id)), isNull(s.invoices.reminderSentAt)))
        .returning({ id: s.invoices.id });
      if (claimed.length) {
        const rows = await db
          .select({
            userId: s.students.userId,
            description: s.invoices.description,
            reference: s.invoices.reference,
            dueDate: s.invoices.dueDate,
            owed: sql<number>`(${s.invoices.amountCents} - ${paid})::bigint`.mapWith(Number),
          })
          .from(s.invoices)
          .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
          .where(inArray(s.invoices.id, claimed.map((c) => c.id)));
        const open = rows.filter((r) => r.owed > 0);
        if (open.length) {
          await db.insert(s.notifications).values(
            open.map((r) => ({
              tenantId,
              userId: r.userId,
              kind: "financeiro" as const,
              title: r.dueDate === today ? "Pagamento vence hoje" : "Pagamento a vencer",
              body: `${r.description}: ${formatKz(r.owed)} até ${formatDate(r.dueDate)}. Referência ${r.reference}.`,
              href: "/estudante/propinas",
            })),
          );
        }
        reminders = open.length;
      }
    }
  }

  /* Late fees */
  let lateFees = 0;
  if (percent > 0 && lateFeeFrom) {
    const penalty = sql`(select 1 from invoices m where m.penalty_for_id = ${s.invoices.id})`;
    const overdue = await db
      .select({
        id: s.invoices.id,
        studentId: s.invoices.studentId,
        userId: s.students.userId,
        academicYearId: s.invoices.academicYearId,
        description: s.invoices.description,
        reference: s.invoices.reference,
        amountCents: s.invoices.amountCents,
        paid,
      })
      .from(s.invoices)
      .innerJoin(s.students, eq(s.students.id, s.invoices.studentId))
      .where(
        and(
          ...base,
          eq(s.invoices.kind, "propina"),
          lt(s.invoices.dueDate, today),
          gte(s.invoices.dueDate, lateFeeFrom),
          sql`not exists ${penalty}`,
        ),
      );
    const fines = overdue
      .map((i) => ({ ...i, fee: lateFeeCents(i.amountCents - i.paid, percent) }))
      .filter((i) => i.fee > 0);
    if (fines.length) {
      const created = await db
        .insert(s.invoices)
        .values(
          fines.map((i) => ({
            tenantId,
            studentId: i.studentId,
            academicYearId: i.academicYearId,
            kind: "multa" as const,
            description: `Multa por atraso (${percent.toLocaleString("pt-AO")}%) — ${i.description}`,
            reference: `MT${i.reference}`,
            amountCents: i.fee,
            dueDate: today,
            penaltyForId: i.id,
          })),
        )
        .onConflictDoNothing({ target: s.invoices.penaltyForId })
        .returning({ penaltyForId: s.invoices.penaltyForId, amountCents: s.invoices.amountCents });
      if (created.length) {
        const byId = new Map(fines.map((f) => [f.id, f]));
        await db.insert(s.notifications).values(
          created.map((c) => {
            const f = byId.get(c.penaltyForId!)!;
            return {
              tenantId,
              userId: f.userId,
              kind: "financeiro" as const,
              title: "Multa por atraso aplicada",
              body: `${f.description} passou o prazo. Foi acrescentada uma multa de ${formatKz(c.amountCents)}. Referência MT${f.reference}.`,
              href: "/estudante/propinas",
            };
          }),
        );
      }
      lateFees = created.length;
    }
  }

  return { reminders, lateFees };
}

/** The daily run, for every university. */
export async function applyFeeRulesEverywhere(today?: string) {
  const db = await getDb();
  const tenants = await db.select({ id: s.institutions.id }).from(s.institutions);
  let reminders = 0;
  let lateFees = 0;
  for (const t of tenants) {
    const r = await applyFeeRules(t.id, { today }, db);
    reminders += r.reminders;
    lateFees += r.lateFees;
  }
  return { reminders, lateFees };
}
