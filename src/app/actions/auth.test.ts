import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, notInArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "@/db/seed";
import { LIMITS } from "@/lib/dal/throttle";

/**
 * Sign-in and activation through the real server actions, against the seeded
 * demo university. Only the request (headers), the session cookie and the
 * redirect are replaced.
 */

let ip = "198.51.100.1";
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": ip }),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
const createSession = vi.fn();
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  createSession: (...args: unknown[]) => createSession(...args),
}));

const { loginAction } = await import("./auth");
const { activateAccountAction } = await import("./registration");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const signIn = (email: string, password: string) => loginAction({}, form({ email, password }));
const STUDENT = DEMO_ACCOUNTS[0].email;
const LECTURER = DEMO_ACCOUNTS[1].email;

let n = 0;
beforeEach(async () => {
  createSession.mockClear();
  ip = `198.51.100.${++n}`; // a fresh address per test unless the test changes it
  const db = await getDb();
  await db.delete(schema.authAttempts);
});

describe("sign-in", () => {
  it("signs in with the right password and opens the person's area", async () => {
    await expect(signIn(STUDENT, DEMO_PASSWORD)).rejects.toThrow("REDIRECT /estudante");
    expect(createSession).toHaveBeenCalledOnce();
  });

  it("gives one answer for an unknown email, a wrong password and an account not yet activated", async () => {
    // A student registered by the Secretaria who hasn't activated the account yet.
    const db = await getDb();
    const [pending] = await db
      .select({ id: schema.users.id, email: schema.users.email, hash: schema.users.passwordHash })
      .from(schema.users)
      .where(and(eq(schema.users.role, "student"), notInArray(schema.users.email, DEMO_ACCOUNTS.map((a) => a.email))))
      .limit(1);
    await db.update(schema.users).set({ passwordHash: null }).where(eq(schema.users.id, pending.id));

    const unknown = await signIn("ninguem@unipalanca.test", "qualquer-coisa");
    const wrong = await signIn(STUDENT, "errada-123");
    const notActivated = await signIn(pending.email, "qualquer-coisa");
    expect(unknown.error).toBeTruthy();
    expect(wrong.error).toBe(unknown.error);
    expect(notActivated.error).toBe(unknown.error);
    expect(createSession).not.toHaveBeenCalled();
    await db.update(schema.users).set({ passwordHash: pending.hash }).where(eq(schema.users.id, pending.id));
  });

  it(`locks an account after ${LIMITS.account} wrong passwords, even for the right one`, async () => {
    for (let i = 0; i < LIMITS.account; i++) await signIn(LECTURER, `errada-${i}`);
    const after = await signIn(LECTURER, DEMO_PASSWORD);
    expect(after.error).toMatch(/Demasiadas tentativas/);
    expect(createSession).not.toHaveBeenCalled();

    // Another person can still sign in, from another address.
    ip = "203.0.113.9";
    await expect(signIn(STUDENT, DEMO_PASSWORD)).rejects.toThrow("REDIRECT");
  });

  it("locks unknown emails the same way, so the lock reveals nothing", async () => {
    for (let i = 0; i < LIMITS.account; i++) await signIn("ninguem@unipalanca.test", `errada-${i}`);
    expect((await signIn("ninguem@unipalanca.test", "outra")).error).toMatch(/Demasiadas tentativas/);
  });

  it("logs the start of a burst and the lock, not every attempt", async () => {
    const db = await getDb();
    const [lecturer] = await db.select().from(schema.users).where(eq(schema.users.email, LECTURER));
    const before = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, lecturer.id), inArray(schema.auditLog.action, ["auth.falha", "auth.bloqueio"])));
    for (let i = 0; i < LIMITS.account + 3; i++) await signIn(LECTURER, `errada-${i}`);
    const after = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, lecturer.id), inArray(schema.auditLog.action, ["auth.falha", "auth.bloqueio"])));
    expect(after.length - before.length).toBe(2);
    expect(after.filter((r) => r.action === "auth.bloqueio").length).toBeGreaterThan(0);
  });

  it("forgets earlier mistakes after a successful sign-in", async () => {
    for (let i = 0; i < LIMITS.account - 1; i++) await signIn(STUDENT, `errada-${i}`);
    await expect(signIn(STUDENT, DEMO_PASSWORD)).rejects.toThrow("REDIRECT");
    for (let i = 0; i < LIMITS.account - 1; i++) await signIn(STUDENT, `errada-${i}`);
    await expect(signIn(STUDENT, DEMO_PASSWORD)).rejects.toThrow("REDIRECT");
  });

  it(`blocks an address after ${LIMITS.signInIp} wrong passwords across different emails`, async () => {
    for (let i = 0; i < LIMITS.signInIp; i++) await signIn(`pessoa${i}@unipalanca.test`, "errada");
    expect((await signIn(STUDENT, DEMO_PASSWORD)).error).toMatch(/Demasiadas tentativas/);
  });

  it("tells a suspended person only after the right password", async () => {
    const db = await getDb();
    const email = DEMO_ACCOUNTS[2].email;
    await db.update(schema.users).set({ status: "suspenso" }).where(eq(schema.users.email, email));
    try {
      expect((await signIn(email, "errada-1")).error).not.toMatch(/suspensa/);
      expect((await signIn(email, DEMO_PASSWORD)).error).toMatch(/suspensa/);
      expect(createSession).not.toHaveBeenCalled();
    } finally {
      await db.update(schema.users).set({ status: "activo" }).where(eq(schema.users.email, email));
    }
  });
});

describe("activation", () => {
  const attempt = (identifier: string) =>
    activateAccountAction(
      {},
      form({ identifier, biNumber: "000000000LA000", code: "AAAA-BBBB", password: "nova-senha-123", passwordConfirm: "nova-senha-123" }),
    );

  it(`blocks an address after ${LIMITS.activationIp} wrong attempts`, async () => {
    for (let i = 0; i < LIMITS.activationIp; i++) {
      expect((await attempt(`2026${i}`)).error).not.toMatch(/Demasiadas tentativas/);
    }
    expect((await attempt("20269")).error).toMatch(/Demasiadas tentativas/);
  });

  it("does not count typing mistakes such as passwords that don't match", async () => {
    for (let i = 0; i < LIMITS.activationIp + 2; i++) {
      const result = await activateAccountAction(
        {},
        form({ identifier: "20260001", biNumber: "X", code: "AAAA-BBBB", password: "nova-senha-123", passwordConfirm: "outra-senha-123" }),
      );
      expect(result.error).toMatch(/não coincidem/);
    }
  });
});
