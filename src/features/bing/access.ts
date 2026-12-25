import { and, eq } from "drizzle-orm";
import { prefixFit } from "@/lib/site-address";
import { adminChange, type Result, type SignedIn } from "@/platform/auth/access";
import { carriesBing, linkHolds, revokeLink } from "@/platform/auth/connect-link";
import { bingSourceOf } from "@/platform/db/bing-pages";
import { db, type Tx } from "@/platform/db/client";
import { bingCrawl, bingFeed, bingRow, bingSource, site, siteSource } from "@/platform/db/schema";
import { BingError, bingOrigin, userSites } from "@/platform/providers/bing";
import { planRun } from "@/platform/runs/start-run";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";

/** The key opens only for its site and for the address it was checked at. */
const binding = (siteId: string) => ({ table: "bing_source", row: siteId, field: "sealed_key", context: [bingOrigin()] });

export type Source = typeof bingSource.$inferSelect & { sealedKey: string };
export const keyOf = ({ siteId, sealedKey }: Source) => decryptSecret(sealedKey, binding(siteId));

/** Somebody's website in Bing that could be this one. */
export type Variant = { url: string; matches: boolean };
type Refusal = { ok: false; error: string; detail?: string };
/** `variants`: nothing is connected yet, a person has to say which of these it is. */
export type Connecting = Result<{ variants?: Variant[] }> | Refusal;

/** Which website of the key's account is this one. Of the others nothing is said: they are not the site's. */
async function lookFor(key: string, address: Parameters<typeof prefixFit>[1], chosen: string | undefined): Promise<{ ok: true; siteUrl: string } | { ok: true; variants: Variant[] } | Refusal> {
  let all;
  try {
    all = await userSites(key);
  } catch (error) {
    if (!(error instanceof BingError)) throw error;
    return error.auth ? { ok: false, error: "bing_key_refused" } : { ok: false, error: "bing_failed", detail: error.code };
  }
  const own = all.flatMap((one) => (prefixFit(one.url, address) ? [{ ...one, ...prefixFit(one.url, address)! }] : [])).sort((a, b) => a.rank - b.rank);
  if (!own.length) return { ok: false, error: "bing_site_missing" };
  const verified = own.filter((one) => one.verified);
  if (!verified.length) return { ok: false, error: "bing_site_unverified" };
  const exact = verified.filter(({ matches }) => matches);
  const found = chosen ? verified.find(({ url }) => url === chosen) : exact.length === 1 ? exact[0] : undefined;
  return found ? { ok: true, siteUrl: found.url } : { ok: true, variants: verified.map(({ url, matches }) => ({ url, matches })) };
}

async function store(tx: Tx, siteId: string, siteUrl: string, key: string, confirmedBy: string | null) {
  await tx.insert(bingSource).values({ siteId, siteUrl }).onConflictDoNothing();
  const [held] = await tx.select().from(bingSource).where(eq(bingSource.siteId, siteId)).for("update");
  // Another address of the website starts from nothing: figures of two are never read as one.
  if (held.siteUrl !== siteUrl) {
    await tx.delete(bingRow).where(eq(bingRow.siteId, siteId));
    await tx.delete(bingCrawl).where(eq(bingCrawl.siteId, siteId));
    await tx.delete(bingFeed).where(eq(bingFeed.siteId, siteId));
    await tx.update(bingSource).set({ dataUntil: null, quotaDay: null, quotaMonth: null, quotaReadAt: null, submitSince: null, feedsReadAt: null }).where(eq(bingSource.siteId, siteId));
  }
  await tx.update(bingSource).set({ siteUrl, sealedKey: encryptSecret(key, binding(siteId)), confirmedAt: new Date(), confirmedBy, retryAt: null }).where(eq(bingSource.siteId, siteId));
  // A reading of another address says nothing about this one.
  const values = { state: "connected", lastErrorCode: null, ...(held.siteUrl !== siteUrl && { lastSuccessAt: null }) } as const;
  await tx.insert(siteSource).values({ siteId, kind: "bing", ...values }).onConflictDoUpdate({ target: [siteSource.siteId, siteSource.kind], set: values });
  await planRun(tx, siteId, "bing", new Date());
}

const stateIn = async (tx: Tx, siteId: string) => (await tx.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing"))))[0]?.state;

/**
 * Checks a key at Bing and connects the site with it. The key is kept only then, and only sealed. `chosen`: the variant of the
 * address a person picked. `by`: an admin, or whoever holds a connect link, who cannot replace a connection that works.
 */
export async function connectBing(siteId: string, key: string, chosen: string | undefined, by: SignedIn | { link: string }): Promise<Connecting> {
  const [address] = await db.select({ host: site.host, basePath: site.basePath, displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId));
  if (!address) return { ok: false, error: "site_gone" };
  const found = await lookFor(key, address, chosen);
  if (!found.ok || "variants" in found) return found;
  if (!("link" in by))
    return adminChange(by, { password: null }, async ({ tx, id }) => {
      await store(tx, siteId, found.siteUrl, key, id);
      return { ok: true };
    });
  return db.transaction(async (tx) => {
    if (!(await linkHolds(tx, by.link, siteId)) || !(await carriesBing(by.link, tx))) return { ok: false, error: "link_closed" };
    // Locked before it is read, so that an admin connecting at the same moment is not overwritten.
    const [held] = await tx.select({ siteUrl: bingSource.siteUrl }).from(bingSource).where(eq(bingSource.siteId, siteId)).for("update");
    if ((await stateIn(tx, siteId)) === "connected") return { ok: false, error: "link_closed" };
    // Another address would erase the weeks already read: only an admin decides that.
    if (held && held.siteUrl !== found.siteUrl) return { ok: false, error: "bing_other_address" };
    await store(tx, siteId, found.siteUrl, key, null);
    return { ok: true };
  });
}

/** The key is deleted; what was read stays. */
export async function disconnectBing(siteId: string, by: SignedIn): Promise<Result> {
  let byLink = false;
  const result = await adminChange(by, { password: null }, async ({ tx }) => {
    const [held] = await tx.select().from(bingSource).where(eq(bingSource.siteId, siteId)).for("update");
    byLink = !!held?.sealedKey && held.confirmedBy === null;
    await tx.update(bingSource).set({ sealedKey: null, confirmedAt: null, confirmedBy: null, retryAt: null, submitSince: null }).where(eq(bingSource.siteId, siteId));
    await tx.update(siteSource).set({ state: "not_connected", lastErrorCode: null }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing")));
    return { ok: true };
  });
  // Whoever connected it still has the link and could connect it again.
  if (result.ok && byLink) await revokeLink(siteId);
  return result;
}

/** How Bing stands for a site, without its key. */
export async function bingOf(siteId: string) {
  const [source, [status], [address]] = await Promise.all([
    bingSourceOf(siteId),
    db.select().from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing"))),
    db.select({ host: site.host, basePath: site.basePath, displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId)),
  ]);
  return { source, readAt: status?.lastSuccessAt ?? null, state: status?.state ?? ("not_connected" as const), code: status?.lastErrorCode ?? null, /** The connected address is the one the website answers at. */ matches: !source || !address || !!prefixFit(source.siteUrl, address)?.matches };
}
