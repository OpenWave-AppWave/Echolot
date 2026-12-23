import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";

/** Where it is noon now: a day of the site that ends during a test would make a fresh answer an old one. */
function noonZone() {
  const ahead = 12 - new Date().getUTCHours();
  return ahead === 0 ? "UTC" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
}

/** A site of a test under a host of its own. */
export async function newSite(host: string, values: Partial<typeof site.$inferInsert> = {}) {
  const [row] = await db.insert(site).values({ host, displayUrl: `https://${host}`, brand: "Example", country: "PL", language: "pl", timeZone: noonZone(), ...values }).returning();
  return row;
}
