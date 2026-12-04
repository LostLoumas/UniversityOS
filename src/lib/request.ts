import "server-only";
import { headers } from "next/headers";

/**
 * The client's IP address as reported by the proxy in front of the portal, or
 * null when unknown. Only used to throttle failed attempts; a client that
 * forges the header escapes the per-IP limit but not the per-account one.
 */
export async function clientIp(): Promise<string | null> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || h.get("x-real-ip")?.trim() || null;
}
