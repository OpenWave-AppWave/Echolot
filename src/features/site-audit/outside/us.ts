import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { fact, firm, site } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import type { Us } from "./contacts";

export type Rival = { id: string; name: string; host: string | null; /** Its other websites. */ alsoHosts: string[]; listingId: string | null };
type Site = typeof site.$inferSelect;
export type Surroundings = Us & { site: Site; brand: string; country: string; language: string; rivals: Rival[]; phones: string[] };

/** Our firm as a person confirmed it, with its contacts from the register, and the competitors it has now. */
export async function usOf(siteId: string): Promise<Surroundings> {
  const [[found], facts, rivals] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    db.select({ type: fact.type, value: fact.value }).from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until), inArray(fact.type, ["phone", "address"]))).orderBy(asc(fact.since)),
    db.select({ id: firm.id, name: firm.name, host: firm.host, alsoHosts: firm.alsoHosts, listingId: firm.listingId }).from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(asc(firm.since), asc(firm.name)),
  ]);
  if (!found?.confirmedAt) throw new StepError("final", "profile_not_confirmed");
  const of = (type: string) => facts.filter((one) => one.type === type).map(({ value }) => value);
  return { site: found, brand: found.brand!, country: found.country!, language: found.language!, city: found.city, own: ownOf(found), names: [found.brand!, ...found.brandVariants], phones: of("phone"), addresses: of("address"), rivals };
}
