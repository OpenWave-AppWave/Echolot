import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { prefixFit } from "@/lib/site-address";
import { adminChange, type Result, type SignedIn } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { bingSource, indexNow, site, sitemapAddress } from "@/platform/db/schema";
import { readSitemap, visit } from "@/platform/net/visit-website";
import { planRun } from "@/platform/runs/start-run";

// The switches of the two channels, the key file of IndexNow on the website, and the addresses of its sitemap.

const KB = 1024;
/** The file has to stand at the root of the host: only there it speaks for every address. */
export const fileOf = (displayUrl: string, key: string) => new URL(`/${key}.txt`, displayUrl).href;

/** IndexNow takes addresses of the one host whose file proves the key, and the site may be a part of it. */
export function isOnHost(address: string, { displayUrl, basePath }: { displayUrl: string; basePath: string }) {
  const url = URL.parse(address);
  return url?.host === new URL(displayUrl).host && (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`));
}

/** What is wrong with the key file; null when it is there and right. */
export async function problemOfFile(displayUrl: string, key: string, signal: AbortSignal): Promise<string | null> {
  const address = fileOf(displayUrl, key);
  const { answer, error } = await visit(address, { signal }, { maxBytes: 64 * KB });
  if (error) return error.code === "website_too_large" ? "indexnow_file_wrong" : error.code;
  if (answer.address !== address) return "indexnow_file_moved";
  if (answer.status !== 200) return "indexnow_file_missing";
  return answer.text.trim() === key ? null : "indexnow_file_wrong";
}

const REFUSED = ["indexnow_not_valid", "indexnow_key_refused", "indexnow_urls_refused"];
/** IndexNow refused for a reason that does not pass by itself: nothing is sent until a person has the file checked again. */
export const isStopped = (code: string | null) => code !== null && REFUSED.includes(code);

/** Makes the key once. It is public by design, and nothing is sent yet. */
export async function makeKey(siteId: string): Promise<Result> {
  const [found] = await db.select({ id: site.id }).from(site).where(eq(site.id, siteId));
  if (!found) return { ok: false, error: "site_gone" };
  await db.insert(indexNow).values({ siteId, key: randomBytes(16).toString("hex") }).onConflictDoNothing();
  return { ok: true };
}

/** Looks for the file and, when it is right, switches IndexNow on, or lets it go on after a refusal. */
export async function switchOn(siteId: string, signal: AbortSignal): Promise<Result | { ok: false; error: string; detail: string }> {
  const [found] = await db.select({ key: indexNow.key, displayUrl: site.displayUrl }).from(indexNow).innerJoin(site, eq(site.id, indexNow.siteId)).where(eq(indexNow.siteId, siteId));
  if (!found) return { ok: false, error: "site_gone" };
  const problem = await problemOfFile(found.displayUrl, found.key, signal);
  if (problem) return { ok: false, error: "indexnow_file", detail: problem };
  return db.transaction(async (tx) => {
    const [now] = await tx.select({ enabledAt: indexNow.enabledAt }).from(indexNow).where(eq(indexNow.siteId, siteId)).for("update");
    if (!now) return { ok: false, error: "site_gone" };
    const at = new Date();
    // What changed while it was off is not told: the sitemap is read as if for the first time. A pause that IndexNow asked for
    // and the day between two submissions of everything go on.
    if (!now.enabledAt) await tx.delete(sitemapAddress).where(eq(sitemapAddress.siteId, siteId));
    await tx.update(indexNow).set({ problem: null, checkedAt: at, ...(!now.enabledAt && { enabledAt: at, sitemapAt: null, sitemapPartly: false }) }).where(eq(indexNow.siteId, siteId));
    await planRun(tx, siteId, "submission", at);
    return { ok: true };
  });
}

export async function switchOff(siteId: string): Promise<Result> {
  await db.update(indexNow).set({ enabledAt: null, problem: null }).where(eq(indexNow.siteId, siteId));
  return { ok: true };
}

const DAY_MS = 24 * 60 * 60_000;
/** When everything may be asked for again; null: now. */
export const nextAll = (allAt: Date | null, now = new Date()) => (allAt && allAt.getTime() + DAY_MS > now.getTime() ? new Date(allAt.getTime() + DAY_MS) : null);

/** Has every address of the sitemap told, at most once a day and only while something may be sent. */
export async function submitAll(siteId: string, at = new Date()): Promise<Result> {
  const isFree = and(eq(indexNow.siteId, siteId), isNotNull(indexNow.enabledAt), isNull(indexNow.problem), or(isNull(indexNow.retryAt), lte(indexNow.retryAt, at)), or(isNull(indexNow.allAt), lte(indexNow.allAt, new Date(at.getTime() - DAY_MS))));
  const asked = await db.update(indexNow).set({ allAt: at }).where(isFree).returning({ siteId: indexNow.siteId });
  if (!asked.length) {
    const [now] = await db.select().from(indexNow).where(eq(indexNow.siteId, siteId));
    if (!now?.enabledAt) return { ok: false, error: "indexnow_off" };
    if (now.problem) return { ok: false, error: "indexnow_stopped" };
    return now.retryAt && now.retryAt > at ? { ok: false, error: "indexnow_pause" } : { ok: false, error: "indexnow_once_a_day" };
  }
  await planRun(db, siteId, "submission", at);
  return { ok: true };
}

/** Whether Bing is told about changes: an admin's to say, because it is done with the key they gave. */
export const switchBing = (siteId: string, on: boolean, by: SignedIn): Promise<Result> =>
  adminChange(by, { password: null }, async ({ tx }) => {
    if (on) {
      const [found] = await tx.select({ siteUrl: bingSource.siteUrl, host: site.host, basePath: site.basePath, displayUrl: site.displayUrl }).from(bingSource).innerJoin(site, eq(site.id, bingSource.siteId)).where(eq(bingSource.siteId, siteId));
      if (found && !prefixFit(found.siteUrl, found)?.matches) return { ok: false, error: "bing_mismatch" };
    }
    const [set] = await tx.update(bingSource).set({ submitSince: on ? new Date() : null }).where(and(eq(bingSource.siteId, siteId), isNotNull(bingSource.sealedKey))).returning({ siteId: bingSource.siteId });
    return set || !on ? { ok: true } : { ok: false, error: "bing_not_connected" };
  });

/** A day, less the hours by which one morning may come sooner than the last. */
const READ_AGAIN_MS = 20 * 60 * 60_000;
/** Addresses stored for one site: as many as one sitemap may have. */
const MOST_ADDRESSES = 50_000;
/**
 * Reads the sitemap once a day, and marks what was not in it before as new. The first reading marks nothing.
 * shortcut: the first sitemap robots.txt names and five files of an index, as everywhere; read more when a site has more.
 */
export async function readAddresses(siteId: string, signal: AbortSignal) {
  const [found] = await db.select({ setup: indexNow, displayUrl: site.displayUrl, host: site.host, basePath: site.basePath }).from(indexNow).innerJoin(site, eq(site.id, indexNow.siteId)).where(eq(indexNow.siteId, siteId));
  const { enabledAt, sitemapAt } = found?.setup ?? {};
  if (!enabledAt || (sitemapAt && Date.now() - sitemapAt.getTime() < READ_AGAIN_MS)) return;
  const robots = await visit(new URL("/robots.txt", found.displayUrl).href, { signal }, { maxBytes: 1024 * KB });
  let isWhole = true;
  const { addresses, partly } = await readSitemap(robots, { start: found.displayUrl, host: found.host }, { signal }, async (_, { answer }) => void (isWhole &&= answer?.status === 200));
  const all = [...new Set(addresses.flatMap((one) => URL.parse(one)?.href ?? []))].filter((one) => isOnHost(one, found));
  const urls = all.slice(0, MOST_ADDRESSES);
  const isPartly = partly || all.length > urls.length;
  // After a reading with a hole, old addresses would come back as new ones.
  if (!isWhole || !urls.length) return;
  return async (tx: Tx) => {
    const [now] = await tx.select().from(indexNow).where(eq(indexNow.siteId, siteId)).for("update");
    if (now?.enabledAt?.getTime() !== enabledAt.getTime()) return;
    const at = new Date();
    for (let from = 0; from < urls.length; from += 5000) await tx.insert(sitemapAddress).values(urls.slice(from, from + 5000).map((url) => ({ siteId, url, seenAt: at, isNew: now.sitemapAt !== null }))).onConflictDoNothing();
    // What left the sitemap leaves here too. A part of a sitemap does not show that, so then only when there is no more room.
    if (!isPartly || (await tx.$count(sitemapAddress, eq(sitemapAddress.siteId, siteId))) > MOST_ADDRESSES)
      await tx.delete(sitemapAddress).where(and(eq(sitemapAddress.siteId, siteId), sql`not exists (select 1 from unnest(${sql.param(urls)}::text[]) as listed(url) where listed.url = ${sitemapAddress.url})`));
    await tx.update(indexNow).set({ sitemapAt: at, sitemapPartly: isPartly }).where(eq(indexNow.siteId, siteId));
  };
}
