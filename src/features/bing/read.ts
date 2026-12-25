import { and, asc, eq, inArray } from "drizzle-orm";
import { dayIn } from "@/lib/days";
import { storable } from "@/lib/storable";
import { db, type Tx } from "@/platform/db/client";
import { bingCrawl, bingFeed, bingPage, bingRow, bingSource, page, rawResponse, site, siteSource } from "@/platform/db/schema";
import { type Answer, BingError, crawlStats, feeds, submissionQuota, urlInfo, weeklyStats } from "@/platform/providers/bing";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { keyOf, type Source } from "./access";

// The daily reading of Bing Webmaster Tools. Everything is asked for anew: Bing completes its weeks late, and the same rows
// written twice are one.

/** The studied pages are 3 to 8. */
const MOST_PAGES = 20;
const WAIT_MS = 60 * 60_000;

export async function connected(siteId: string): Promise<Source | null> {
  const [found] = await db.select({ source: bingSource }).from(bingSource).innerJoin(siteSource, and(eq(siteSource.siteId, bingSource.siteId), eq(siteSource.kind, "bing"))).where(and(eq(bingSource.siteId, siteId), eq(siteSource.state, "connected")));
  return found?.source.sealedKey ? (found.source as Source) : null;
}

/** Bing asked for time: nothing is asked of it until then. */
export const holdBack = (siteId: string) => db.update(bingSource).set({ retryAt: new Date(Date.now() + WAIT_MS) }).where(eq(bingSource.siteId, siteId));
/** A lost access marks this site alone. */
export const markLost = ({ siteId, sealedKey }: Source, code: string) =>
  db.transaction(async (tx) => {
    // A key given meanwhile is not to blame for the old one.
    const [now] = await tx.select({ sealedKey: bingSource.sealedKey }).from(bingSource).where(eq(bingSource.siteId, siteId)).for("update");
    if (now?.sealedKey === sealedKey) await tx.update(siteSource).set({ state: "needs_attention", lastErrorCode: code }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing"), eq(siteSource.state, "connected")));
  });

/** What a refusal means. One page Bing says nothing of fails alone (`aside`). */
async function refused(error: unknown, source: Source, aside: boolean): Promise<never> {
  if (!(error instanceof BingError)) throw error;
  if (error.code === "too_many") {
    await holdBack(source.siteId);
    throw new StepError("later", "too_many");
  }
  if (["not_sent", "no_answer", "provider_error"].includes(error.code)) throw new StepError("retry", error.code);
  if (!error.auth || (aside && error.code === "bing_no_access")) throw new StepError("unit", error.code);
  await markLost(source, error.code);
  throw new StepError("final", error.code);
}

/** Whether the source is still the one that was asked; it stays locked, so that nobody changes it while rows are written. */
async function stillReads(tx: Tx, { siteId, siteUrl, sealedKey }: Source) {
  const [now] = await tx.select().from(bingSource).where(eq(bingSource.siteId, siteId)).for("update");
  return now?.siteUrl === siteUrl && now.sealedKey === sealedKey;
}
export async function keep(tx: Tx, { siteId, siteUrl }: Source, report: string, { packed, bytes }: Answer["raw"]) {
  const [{ id }] = await tx.insert(rawResponse).values({ siteId, body: packed, bytes, about: { source: "bing", property: siteUrl, report } }).returning({ id: rawResponse.id });
  return id;
}

/** Stores a unit when the source is still the one that was asked. */
const storing = (source: Source, write: (tx: Tx) => Promise<void>) => async (tx: Tx) => ((await stillReads(tx, source)) ? write(tx) : ("unusable" as const));

async function readStats(source: Source, grain: "query" | "page") {
  const { siteId, siteUrl } = source;
  const { rows, raw } = await weeklyStats(keyOf(source), siteUrl, grain);
  // One key once a week, whatever Bing repeats: a second line of it is not known to be another count.
  const values = [...new Map(rows.map((row) => [`${row.day} ${row.key}`, { ...row, key: storable("", row.key) as string, siteId, grain }])).values()];
  return storing(source, async (tx) => {
    // A week is replaced as a whole: what left its top list no longer counts.
    const days = [...new Set(values.map(({ day }) => day))];
    if (days.length) await tx.delete(bingRow).where(and(eq(bingRow.siteId, siteId), eq(bingRow.grain, grain), inArray(bingRow.day, days)));
    for (let from = 0; from < values.length; from += 2000) await tx.insert(bingRow).values(values.slice(from, from + 2000)).onConflictDoNothing();
    await keep(tx, source, grain === "query" ? "queries" : "pages", raw);
    if (grain === "page") return;
    if (days.length) await tx.update(bingSource).set({ dataUntil: days.sort().at(-1) }).where(eq(bingSource.siteId, siteId));
    await tx.update(siteSource).set({ lastSuccessAt: new Date(), lastErrorCode: null }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing")));
  });
}

async function readPage(source: Source, pageId: string) {
  const { siteId, siteUrl } = source;
  const [found] = await db.select({ address: page.address, displayUrl: site.displayUrl, timeZone: site.timeZone }).from(page).innerJoin(site, eq(site.id, page.siteId)).where(and(eq(page.id, pageId), eq(page.siteId, siteId)));
  if (!found) return;
  const { href } = new URL(found.address, found.displayUrl);
  const day = dayIn(new Date(), found.timeZone);
  const [asked] = await db.select({ day: bingPage.day }).from(bingPage).where(and(eq(bingPage.pageId, pageId), eq(bingPage.day, day)));
  // Of an address outside the one that is connected Bing says nothing.
  if (asked || !href.startsWith(siteUrl)) return;
  const { info, raw } = await urlInfo(keyOf(source), siteUrl, href);
  return storing(source, async (tx) => {
    const rawResponseId = await keep(tx, source, `address:${href}`, raw);
    // Nothing said is no data, and the last reading stays with its day.
    if (info) await tx.insert(bingPage).values({ pageId, siteId, day, readAt: new Date(), ...info, rawResponseId }).onConflictDoNothing();
  });
}

/** How many addresses may still be submitted, now. */
export async function readQuota(source: Source) {
  const { day, month, raw } = await submissionQuota(keyOf(source), source.siteUrl);
  const store = storing(source, async (tx) => {
    await tx.update(bingSource).set({ quotaDay: day, quotaMonth: month, quotaReadAt: new Date() }).where(eq(bingSource.siteId, source.siteId));
    await keep(tx, source, "quota", raw);
  });
  return { left: Math.min(day, month), store };
}

const PARTS: Record<string, (source: Source) => Promise<(tx: Tx) => Promise<void | "unusable">>> = {
  queries: (source) => readStats(source, "query"),
  pages: (source) => readStats(source, "page"),
  crawl: async (source) => {
    const { rows, raw } = await crawlStats(keyOf(source), source.siteUrl);
    return storing(source, async (tx) => {
      for (const { day, ...counts } of rows) await tx.insert(bingCrawl).values({ siteId: source.siteId, day, ...counts }).onConflictDoUpdate({ target: [bingCrawl.siteId, bingCrawl.day], set: counts });
      await keep(tx, source, "crawl", raw);
    });
  },
  quota: async (source) => (await readQuota(source)).store,
  sitemaps: async (source) => {
    const { rows, raw } = await feeds(keyOf(source), source.siteUrl);
    return storing(source, async (tx) => {
      await tx.delete(bingFeed).where(eq(bingFeed.siteId, source.siteId));
      if (rows.length) await tx.insert(bingFeed).values(rows.map((row) => ({ ...row, url: storable("", row.url) as string, status: storable("", row.status) as string | null, siteId: source.siteId }))).onConflictDoNothing();
      await tx.update(bingSource).set({ feedsReadAt: new Date() }).where(eq(bingSource.siteId, source.siteId));
      await keep(tx, source, "sitemaps", raw);
    });
  },
};

export const READ_BING: StepDefinition = {
  key: "read_bing",
  units: async ({ siteId }: StepContext) => {
    if (!(await connected(siteId))) throw new StepError("skip", "not_connected");
    const studied = await db.select({ id: page.id }).from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true))).orderBy(asc(page.createdAt), asc(page.address)).limit(MOST_PAGES);
    return [...Object.keys(PARTS), ...studied.map(({ id }) => id)];
  },
  run: async (unit, { siteId }) => {
    const source = await connected(siteId);
    if (!source) throw new StepError("final", "not_connected");
    if (source.retryAt && source.retryAt > new Date()) throw new StepError("later", "too_many");
    const isPart = unit in PARTS;
    try {
      return await (isPart ? PARTS[unit](source) : readPage(source, unit));
    } catch (error) {
      return refused(error, source, !isPart);
    }
  },
};
export const BING_STEPS: StepDefinition[] = [READ_BING];
