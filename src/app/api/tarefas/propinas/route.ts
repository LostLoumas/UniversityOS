import { createHash, timingSafeEqual } from "node:crypto";
import { purgeSessions } from "@/lib/auth";
import { applyFeeRulesEverywhere } from "@/lib/dal/fees";

/**
 * Daily task: payment reminders and late fees for every student, including
 * those who haven't opened the portal. Call it once a day from a scheduler
 * with `Authorization: Bearer $CRON_SECRET`. Disabled when CRON_SECRET is unset.
 * It also deletes sign-in sessions that have expired or gone idle.
 */
async function run(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const digest = (v: string) => createHash("sha256").update(v).digest();
  if (!secret || !timingSafeEqual(digest(given), digest(secret))) {
    return new Response("Não autorizado.", { status: 401 });
  }
  const result = await applyFeeRulesEverywhere();
  await purgeSessions();
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}

export const GET = run;
export const POST = run;
