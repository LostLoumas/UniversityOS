import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/db/seed";
import type { Viewer } from "@/lib/auth";
import { verifyPassword } from "@/lib/password";

/** Own password, other sessions, idle timeout and the purge, against the seeded demo university. */

let token: string | undefined;
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => (token ? { value: token } : undefined), set: () => {}, delete: () => {} }),
}));
vi.mock("next/cache", async (original) => ({ ...(await original<typeof import("next/cache")>()), io: async () => {} }));

const { getViewer, purgeSessions } = await import("@/lib/auth");
const { changeOwnPassword, endOwnOtherSessions, getOwnAccount, PASSWORD_CHANGE_LIMIT } = await import("./account");

const hash = (t: string) => createHash("sha256").update(t).digest("hex");
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const inDays = (d: number) => new Date(Date.now() + d * 86_400_000);

let lecturer: Viewer;
let student: Viewer;
let originalHash: string | null;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return { userId: u.id, tenantId: u.tenantId, role: u.role, fullName: u.fullName, email: u.email };
}

async function session(v: Viewer, id: string, lastSeenAt = new Date(), expiresAt = inDays(7)) {
  const db = await getDb();
  await db.insert(schema.sessions).values({ id, userId: v.userId, tenantId: v.tenantId, lastSeenAt, expiresAt });
}

beforeAll(async () => {
  lecturer = await viewerFor(DEMO_ACCOUNTS[1].email);
  student = await viewerFor(DEMO_ACCOUNTS[0].email);
  const db = await getDb();
  [{ originalHash }] = await db.select({ originalHash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, lecturer.userId));
});

beforeEach(async () => {
  const db = await getDb();
  await db.delete(schema.sessions);
  await db.delete(schema.authAttempts);
  await db.update(schema.users).set({ passwordHash: originalHash }).where(eq(schema.users.id, lecturer.userId));
  token = undefined;
});

describe("changing one's own password", () => {
  const change = (current: string, next: string, confirm = next) => changeOwnPassword(lecturer, "aqui", { current, next, confirm });

  it("refuses a wrong current password, a short or mismatched new one, and the same one again", async () => {
    expect(await change("errada-123", "nova-palavra-1")).toMatchObject({ ok: false, field: "current" });
    expect(await change(DEMO_PASSWORD, "curta")).toMatchObject({ ok: false, field: "next" });
    expect(await change(DEMO_PASSWORD, "nova-palavra-1", "outra-palavra-1")).toMatchObject({ ok: false, field: "confirm" });
    expect(await change(DEMO_PASSWORD, DEMO_PASSWORD)).toMatchObject({ ok: false, field: "next" });
  });

  it("refuses a student's BI or student number as the new password", async () => {
    const db = await getDb();
    const [u] = await db.select({ bi: schema.users.biNumber }).from(schema.users).where(eq(schema.users.id, student.userId));
    const [{ hash: before }] = await db.select({ hash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, student.userId));
    const r = await changeOwnPassword(student, null, { current: DEMO_PASSWORD, next: u.bi!.toLowerCase(), confirm: u.bi!.toLowerCase() });
    expect(r).toMatchObject({ ok: false, field: "next" });
    const [{ hash: after }] = await db.select({ hash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, student.userId));
    expect(after).toBe(before);
  });

  it("changes it, ends the other sessions and keeps this one", async () => {
    await session(lecturer, "aqui");
    await session(lecturer, "telemovel");
    await session(lecturer, "outro-pc");
    await session(student, "do-estudante");
    const r = await change(DEMO_PASSWORD, "nova-palavra-1");
    expect(r).toEqual({ ok: true, ended: 2 });

    const db = await getDb();
    const left = await db.select({ id: schema.sessions.id }).from(schema.sessions);
    expect(left.map((x) => x.id).sort()).toEqual(["aqui", "do-estudante"]);
    const [{ passwordHash }] = await db.select({ passwordHash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, lecturer.userId));
    expect(await verifyPassword("nova-palavra-1", passwordHash!)).toBe(true);
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "auth.palavra_passe"));
    expect(log.some((l) => l.actorUserId === lecturer.userId)).toBe(true);
  });

  it(`stops guessing after ${PASSWORD_CHANGE_LIMIT} wrong current passwords`, async () => {
    for (let i = 0; i < PASSWORD_CHANGE_LIMIT; i++) await change(`errada-${i}`, "nova-palavra-1");
    const r = await change(DEMO_PASSWORD, "nova-palavra-1");
    expect(r).toMatchObject({ ok: false });
    expect(r.ok === false && r.error).toMatch(/Demasiadas tentativas/);
  });
});

describe("sessions", () => {
  it("signs out the other devices on request", async () => {
    await session(lecturer, "aqui");
    await session(lecturer, "telemovel");
    expect((await getOwnAccount(lecturer)).sessions).toBe(2);
    expect(await endOwnOtherSessions(lecturer, "aqui")).toBe(1);
    expect((await getOwnAccount(lecturer)).sessions).toBe(1);
  });

  it("ends a staff session after 8 idle hours, a student's after 72, and renews the time seen", async () => {
    token = "t-docente";
    await session(lecturer, hash(token), hoursAgo(9));
    expect(await getViewer()).toBeNull();

    token = "t-docente-activo";
    await session(lecturer, hash(token), hoursAgo(1));
    expect((await getViewer())?.userId).toBe(lecturer.userId);
    const db = await getDb();
    const [{ lastSeenAt }] = await db.select({ lastSeenAt: schema.sessions.lastSeenAt }).from(schema.sessions).where(eq(schema.sessions.id, hash(token)));
    expect(Date.now() - lastSeenAt.getTime()).toBeLessThan(60_000);

    token = "t-estudante";
    await session(student, hash(token), hoursAgo(9));
    expect((await getViewer())?.userId).toBe(student.userId);
    token = "t-estudante-ausente";
    await session(student, hash(token), hoursAgo(73));
    expect(await getViewer()).toBeNull();
  });

  it("purges expired and long-idle sessions", async () => {
    await session(lecturer, "expirada", new Date(), hoursAgo(1));
    await session(student, "parada", hoursAgo(80));
    await session(student, "viva", hoursAgo(1));
    await purgeSessions();
    const db = await getDb();
    expect((await db.select({ id: schema.sessions.id }).from(schema.sessions)).map((x) => x.id)).toEqual(["viva"]);
  });
});
