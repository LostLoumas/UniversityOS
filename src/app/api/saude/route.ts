import { connection } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";
import { migrationStatus } from "@/db/migrations";

/**
 * Health check for the load balancer or uptime monitor: 200 when the database
 * answers and has every migration, 503 otherwise. Public, and says nothing
 * beyond that (the cause goes to the server log).
 */
export async function GET() {
  await connection();
  const headers = { "cache-control": "no-store" };
  const started = Date.now();
  try {
    const db = await getDb();
    await db.execute(sql`select 1`);
    const status = await migrationStatus(db);
    if (!status.upToDate) {
      return Response.json({ estado: "indisponivel", motivo: "migracoes_em_falta" }, { status: 503, headers });
    }
    return Response.json({ estado: "ok", migracao: status.expected, ms: Date.now() - started }, { headers });
  } catch (err) {
    console.error(JSON.stringify({ level: "error", source: "api/saude", message: err instanceof Error ? err.message : String(err) }));
    return Response.json({ estado: "indisponivel", motivo: "base_de_dados" }, { status: 503, headers });
  }
}
