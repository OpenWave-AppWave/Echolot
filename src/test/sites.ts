import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";

/** A site of a test under a host of its own. */
export async function newSite(host: string, values: Partial<typeof site.$inferInsert> = {}) {
  const [row] = await db.insert(site).values({ host, displayUrl: `https://${host}`, brand: "Example", country: "PL", language: "pl", ...values }).returning();
  return row;
}
