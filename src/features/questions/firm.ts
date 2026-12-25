import { and, asc, eq, isNull } from "drizzle-orm";
import { db, type Tx } from "@/platform/db/client";
import { firm, site } from "@/platform/db/schema";
import { names } from "@/lib/phrases";
import type { Firm } from "./rules";

export type FirmNow = Firm & { brand: string; city: string | null; country: string; timeZone: string };
/** What a person confirmed about the firm: the set is made of it and checked against it. */
export async function firmNow(siteId: string, on: Pick<Tx, "select"> = db): Promise<FirmNow | null> {
  const [found] = await on.select().from(site).where(eq(site.id, siteId));
  if (!found?.confirmedAt) return null;
  const rivals = await on.select({ name: firm.name }).from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(asc(firm.since), asc(firm.name));
  const brands = [found.brand!, ...found.brandVariants];
  // A firm of the same name cannot be told apart in a question.
  const competitors = rivals.map(({ name }) => name).filter((name) => !names(name, brands));
  return { brand: found.brand!, brands, services: found.services, competitors, language: found.language!, city: found.city, country: found.country!, timeZone: found.timeZone };
}
