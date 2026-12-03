import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/db";
import { topUpDemo } from "./seed";

describe("demo top-up", () => {
  it("adds the demo administrator to a demo database created without it, once", async () => {
    const db = await getDb();
    await db.delete(schema.users).where(eq(schema.users.email, "admin@unipalanca.test"));
    expect(await topUpDemo(db)).toBe(1);
    const [admin] = await db.select().from(schema.users).where(eq(schema.users.email, "admin@unipalanca.test"));
    expect(admin.role).toBe("institution_admin");
    expect(admin.passwordHash).toBeTruthy();
    expect(await topUpDemo(db)).toBe(0);
  });
});
