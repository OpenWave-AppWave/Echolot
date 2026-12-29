import { createHash } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { firm, site, siteLookalike } from "@/platform/db/schema";
import type { Listing } from "./checked";
import { mentions } from "./detect";
import type { Firm } from "./outcome";
import type { RegisterRow } from "./prompt";

export type Known = { facts: RegisterRow[]; listing: Listing };
/** What another feature knows of the site as one run saw it, or with `at` as it stood then; the worker joins the two. */
export type KnownIn = (of: { siteId: string; runId: string; at?: Date }) => Promise<Known>;

export type Rival = { id: string; name: string; host: string | null; /** Its other websites: all of them are this one firm. */ alsoHosts?: string[] };
export const hostsOf = ({ host, alsoHosts = [] }: Rival) => [...(host ? [host] : []), ...alsoHosts];
export type Us = Firm & { brand: string; host: string; city: string | null; country: string; language: string; services: string[]; /** Those a member chose. */ rivals: Rival[] };

/** The list as it stood at a moment; when there was none yet, the first one that was made afterwards, so that a measurement gets its shares once and keeps them. */
function listAt<F extends { since: Date; until: Date | null }>(all: F[], at: Date): F[] {
  const on = (moment: Date) => all.filter(({ since, until }) => since <= moment && (!until || until > moment));
  const then = on(at);
  const first = all.find(({ since }) => since > at);
  return then.length || !first ? then : on(first.since);
}

/** Our firm and its competitors, as people confirmed them. `at`: with the list of that moment, so that a swap changes no earlier measurement. */
export async function usOf(siteId: string, at?: Date): Promise<Us | null> {
  const [[found], firms, lookalikes] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    db.select({ id: firm.id, name: firm.name, host: firm.host, alsoHosts: firm.alsoHosts, since: firm.since, until: firm.until }).from(firm).where(and(eq(firm.siteId, siteId), at ? undefined : isNull(firm.until))).orderBy(asc(firm.since), asc(firm.name)),
    db.select().from(siteLookalike).where(eq(siteLookalike.siteId, siteId)).orderBy(asc(siteLookalike.value)),
  ]);
  if (!found?.confirmedAt) return null;
  const rivals = (at ? listAt(firms, at) : firms).map(({ id, name, host, alsoHosts }) => ({ id, name, host, alsoHosts }));
  const { brand, city, services } = found;
  const names = [brand!, ...found.brandVariants];
  const like = (kind: string) => lookalikes.filter((one) => one.kind === kind).map(({ value }) => value);
  return {
    brand: brand!, host: found.host, city, services, rivals, country: found.country!, language: found.language!,
    // A service that is a part of the name shows nothing: it stands wherever the name does.
    names: { names, context: [...(city ? [city] : []), ...services].filter((words) => !names.some((name) => mentions(name, words))), notUs: like("words") },
    own: ownOf(found),
    notUs: like("host"),
  };
}

/** What a reading was made with. When it changes, the newest answers can be read again. */
export const fingerprint = ({ names }: Us, { facts, listing }: Known) => createHash("sha256").update(JSON.stringify([names, facts.map(({ type, subject, value, holds }) => [type, subject, value, holds]).sort(), listing])).digest("base64url");
