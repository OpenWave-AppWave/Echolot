import { randomBytes } from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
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
    // What changed while it was off is not told: the sitemap is read as if for the first time.
    if (!now.enabledAt) await tx.delete(sitemapAddress).where(eq(sitemapAddress.siteId, siteId));
    await tx.update(indexNow).set({ problem: null, checkedAt: at, retryAt: null, ...(!now.enabledAt && { enabledAt: at, allAt: null, sitemapAt: null }) }).where(eq(indexNow.siteId, siteId));
    await planRun(tx, siteId, "submission", at);
    return { ok: true };
  });
}

export async function switchOff(siteId: string): Promise<Result> {
  await db.update(indexNow).set({ enabledAt: null, problem: null, retryAt: null }).where(eq(indexNow.siteId, siteId));
  return { ok: true };
}

/** Has every address of the sitemap told, once. */
export async function submitAll(siteId: string): Promise<Result> {
  const at = new Date();
  const asked = await db.update(indexNow).set({ allAt: at }).where(and(eq(indexNow.siteId, siteId), isNotNull(indexNow.enabledAt))).returning({ siteId: indexNow.siteId });
  if (!asked.length) return { ok: false, error: "indexnow_off" };
  await planRun(db, siteId, "submission", at);
  return { ok: true };
}

/** Whether Bing is told about changes: an admin's to say, because it is done with the key they gave. */
export const switchBing = (siteId: string, on: boolean, by: SignedIn): Promise<Result> =>
  adminChange(by, { password: null }, async ({ tx }) => {
    const [set] = await tx.update(bingSource).set({ submitSince: on ? new Date() : null }).where(and(eq(bingSource.siteId, siteId), isNotNull(bingSource.sealedKey))).returning({ siteId: bingSource.siteId });
    return set || !on ? { ok: true } : { ok: false, error: "bing_not_connected" };
  });

/** A day, less the hours by which one morning may come sooner than the last. */
const READ_AGAIN_MS = 20 * 60 * 60_000;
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
  const { addresses } = await readSitemap(robots, { start: found.displayUrl, host: found.host }, { signal }, async (_, { answer }) => void (isWhole &&= answer?.status === 200));
  const urls = [...new Set(addresses.flatMap((one) => URL.parse(one)?.href ?? []))].filter((one) => isOnHost(one, found));
  // After a reading with a hole, old addresses would come back as new ones.
  if (!isWhole || !urls.length) return;
  return async (tx: Tx) => {
    const [now] = await tx.select().from(indexNow).where(eq(indexNow.siteId, siteId)).for("update");
    if (now?.enabledAt?.getTime() !== enabledAt.getTime()) return;
    const at = new Date();
    for (let from = 0; from < urls.length; from += 5000) await tx.insert(sitemapAddress).values(urls.slice(from, from + 5000).map((url) => ({ siteId, url, seenAt: at, isNew: now.sitemapAt !== null }))).onConflictDoNothing();
    await tx.update(indexNow).set({ sitemapAt: at }).where(eq(indexNow.siteId, siteId));
  };
}
