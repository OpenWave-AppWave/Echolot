import { and, asc, eq, isNull } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { isPortal } from "@/lib/portals";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { firm, site } from "@/platform/db/schema";
import { MOST_FIRMS } from "./profile";

// The list of competitors, changed by a member one firm at a time. A firm that leaves it keeps its history.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Active = typeof firm.$inferSelect;
export type FirmsChanged = { ok: true } | { ok: false; error: "site_gone" | "firm_gone" | "firm_known" | "firm_own" | "firm_portal" | "firms_full" | "address_invalid" };
const ADDED = JSON.stringify({ added: true });

/** One change of the list at a time, so that two members never go over its limit together. */
const changing = (siteId: string, change: (tx: Tx, active: Active[], own: string[]) => Promise<FirmsChanged>) =>
  db.transaction(async (tx): Promise<FirmsChanged> => {
    const [about] = await tx.select().from(site).where(eq(site.id, siteId)).for("update");
    if (!about?.confirmedAt) return { ok: false, error: "site_gone" };
    const active = await tx.select().from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(asc(firm.since));
    return change(tx, active, ownOf(about).map(({ host }) => host));
  });

const isWithin = (one: string, other: string) => one === other || one.endsWith(`.${other}`) || other.endsWith(`.${one}`);
/** The public name of a website that may be a competitor's, or why it may not. */
function hostFrom(typed: string, active: Active[], own: string[]): { host: string } | { error: "address_invalid" | "firm_own" | "firm_portal" | "firm_known" } {
  const host = siteAddress(typed)?.host;
  if (!host || host.includes(":")) return { error: "address_invalid" };
  if (own.some((one) => isWithin(host, one))) return { error: "firm_own" };
  if (isPortal(host)) return { error: "firm_portal" };
  return active.some((one) => one.host === host || one.alsoHosts.includes(host)) ? { error: "firm_known" } : { host };
}

/** `instead`: the firm that gives up its place. */
export const addFirm = (siteId: string, typed: string, { name, instead }: { name?: string; instead?: string } = {}) =>
  changing(siteId, async (tx, active, own) => {
    const found = hostFrom(typed, active, own);
    if ("error" in found) return { ok: false, error: found.error };
    if (instead && !active.some(({ id }) => id === instead)) return { ok: false, error: "firm_gone" };
    if (active.length - (instead ? 1 : 0) >= MOST_FIRMS) return { ok: false, error: "firms_full" };
    const at = new Date();
    if (instead) await tx.update(firm).set({ until: at }).where(eq(firm.id, instead));
    await tx.insert(firm).values({ siteId, name: name || found.host, host: found.host, reason: ADDED, since: at });
    return { ok: true };
  });

/** Another website of a firm on the list: from now on both are one firm wherever it is counted. */
export const addDomain = (siteId: string, firmId: string, typed: string) =>
  changing(siteId, async (tx, active, own) => {
    const one = active.find(({ id }) => id === firmId);
    if (!one) return { ok: false, error: "firm_gone" };
    const found = hostFrom(typed, active, own);
    if ("error" in found) return { ok: false, error: found.error };
    // One that was known by its listing alone has a website now.
    await tx.update(firm).set(one.host ? { alsoHosts: [...one.alsoHosts, found.host] } : { host: found.host }).where(eq(firm.id, firmId));
    return { ok: true };
  });

export const removeDomain = (siteId: string, firmId: string, host: string) =>
  changing(siteId, async (tx, active) => {
    const one = active.find(({ id, alsoHosts }) => id === firmId && alsoHosts.includes(host));
    if (!one) return { ok: false, error: "firm_gone" };
    await tx.update(firm).set({ alsoHosts: one.alsoHosts.filter((other) => other !== host) }).where(eq(firm.id, firmId));
    return { ok: true };
  });

const KEPT_AWAY = 90 * 86_400_000;
/** "Not now": the proposal stays away for 90 days, and nothing else changes. */
export const refuseFirm = (siteId: string, key: string) =>
  db.transaction(async (tx): Promise<FirmsChanged> => {
    const [about] = await tx.select({ refused: site.swapRefused }).from(site).where(eq(site.id, siteId)).for("update");
    if (!about) return { ok: false, error: "site_gone" };
    const still = about.refused.filter((one) => one.key !== key && Date.now() - new Date(one.at).getTime() < KEPT_AWAY);
    await tx.update(site).set({ swapRefused: [...still, { key, at: new Date().toISOString() }] }).where(eq(site.id, siteId));
    return { ok: true };
  });

export const firmsListed = (siteId: string) => db.select({ id: firm.id, name: firm.name, host: firm.host, alsoHosts: firm.alsoHosts }).from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(asc(firm.since), asc(firm.name));
