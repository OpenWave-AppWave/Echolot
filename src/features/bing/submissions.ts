import { and, count, desc, eq, gte, inArray, isNotNull, max, min, notExists, notInArray, or, sql } from "drizzle-orm";
import { OFFER_KINDS } from "@/platform/db/bing-pages";
import { db, type Tx } from "@/platform/db/client";
import { bingSource, changeSubmission, type Channel, indexNow, page, rawResponse, run, runPlan, site, siteChange, sitemapAddress } from "@/platform/db/schema";
import { BingError, MOST_AT_ONCE as MOST_FOR_BING, submitUrls } from "@/platform/providers/bing";
import { MOST_AT_ONCE as MOST_FOR_INDEXNOW, tell } from "@/platform/providers/indexnow";
import { planRun } from "@/platform/runs/start-run";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { bingOf, keyOf, type Source } from "./access";
import { fileOf, isOnHost, isStopped, nextAll, problemOfFile, readAddresses } from "./indexnow";
import { nextMorning } from "./plan";
import { connected, holdBack, keep, markLost, readQuota } from "./read";

// Tells Bing and IndexNow which pages changed. Nothing says "waiting" in the database: an address waits while its newest
// change is later than the one its last accepted submission told about, so a refusal or a silence changes nothing.

const HOUR_MS = 60 * 60_000;
/** What was left waiting (a quota, a silence) is tried again after this. */
const AGAIN_MS = 6 * HOUR_MS;
/** One look at the website finds the changes of several pages: they go together. */
const TOGETHER_MS = 2 * 60_000;
const FROM = "08:00";

export type Waiting = { url: string; pageId: string | null; covers: Date };

async function setupOf(siteId: string) {
  const [found] = await db
    .select({ displayUrl: site.displayUrl, basePath: site.basePath, submitSince: bingSource.submitSince, enabledAt: indexNow.enabledAt, allAt: indexNow.allAt })
    .from(site).leftJoin(bingSource, eq(bingSource.siteId, site.id)).leftJoin(indexNow, eq(indexNow.siteId, site.id)).where(eq(site.id, siteId));
  return found;
}
type Setup = Awaited<ReturnType<typeof setupOf>>;

/** The studied pages of which more than the date changed since the channel was switched on and were not taken yet: a handful. */
async function changedPages(siteId: string, channel: Channel, about: Setup): Promise<Waiting[]> {
  const since = channel === "bing" ? about?.submitSince : about?.enabledAt;
  if (!since) return [];
  // The quota of Bing is small: it goes to the pages that sell.
  const changed = await db.select({ pageId: page.id, address: page.address, covers: max(siteChange.at) }).from(siteChange).innerJoin(page, eq(page.id, siteChange.pageId)).where(and(eq(siteChange.siteId, siteId), gte(siteChange.at, since), sql`${siteChange.field} is distinct from 'date'`, channel === "bing" ? inArray(page.kind, [...OFFER_KINDS]) : undefined)).groupBy(page.id);
  const found = changed.map(({ pageId, address, covers }) => ({ url: new URL(address, about.displayUrl).href, pageId, covers: covers! })).filter(({ url }) => channel === "bing" || isOnHost(url, about));
  if (!found.length) return [];
  const told = await db.select({ url: changeSubmission.url, covers: max(changeSubmission.covers) }).from(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, channel), eq(changeSubmission.accepted, true), inArray(changeSubmission.url, found.map(({ url }) => url)))).groupBy(changeSubmission.url);
  const last = new Map(told.map(({ url, covers }) => [url, covers!]));
  return found.filter(({ url, covers }) => !last.has(url) || covers > last.get(url)!);
}

/** Of the sitemap, up to 50 000 rows, so the database picks: what is new, or everything once somebody asked for that. */
function listedAddresses(siteId: string, { enabledAt, allAt }: Setup) {
  const all = allAt && enabledAt && allAt > enabledAt ? allAt.toISOString() : null;
  const covers = sql`greatest(case when ${sitemapAddress.isNew} then ${sitemapAddress.seenAt} end, ${all}::timestamptz)`;
  const told = db.select({ one: sql`1` }).from(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, "indexnow"), eq(changeSubmission.accepted, true), eq(changeSubmission.url, sitemapAddress.url), sql`${changeSubmission.covers} >= ${covers}`));
  return { covers: covers.mapWith(sitemapAddress.seenAt), waits: and(eq(sitemapAddress.siteId, siteId), sql`${covers} is not null`, notExists(told)) };
}

/** The addresses that this search engine has not taken yet, the oldest change first. None while it is switched off. */
export async function waitingFor(siteId: string, channel: Channel, most = MOST_FOR_INDEXNOW): Promise<Waiting[]> {
  const about = await setupOf(siteId);
  const pages = await changedPages(siteId, channel, about);
  const { covers, waits } = listedAddresses(siteId, about);
  const listed = channel === "indexnow" && about?.enabledAt ? await db.select({ url: sitemapAddress.url, covers }).from(sitemapAddress).where(waits).orderBy(covers, sitemapAddress.url).limit(most) : [];
  const found = new Map<string, Waiting>(listed.map((one) => [one.url, { ...one, pageId: null }]));
  for (const one of pages) found.set(one.url, { ...one, covers: new Date(Math.max(one.covers.getTime(), found.get(one.url)?.covers.getTime() ?? 0)) });
  return [...found.values()].sort((a, b) => a.covers.getTime() - b.covers.getTime() || a.url.localeCompare(b.url)).slice(0, most);
}

/** How many there are, without taking them out of the database. */
export async function countWaiting(siteId: string, channel: Channel): Promise<number> {
  const about = await setupOf(siteId);
  const pages = await changedPages(siteId, channel, about);
  if (channel === "bing" || !about?.enabledAt) return pages.length;
  return pages.length + (await db.$count(sitemapAddress, and(listedAddresses(siteId, about).waits, notInArray(sitemapAddress.url, pages.map(({ url }) => url)))));
}

/** What came of one batch. An answer is a fact whoever holds the run, so it is stored at once, and as it came. */
const record = (siteId: string, channel: Channel, batch: Waiting[], { accepted, code }: { accepted: boolean; code: string | null }, keepRaw: ((tx: Tx) => Promise<string>) | null) =>
  db.transaction(async (tx) => {
    const sentAt = new Date();
    const rawResponseId = keepRaw && (await keepRaw(tx));
    await tx.delete(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, channel), eq(changeSubmission.accepted, false)));
    for (let from = 0; from < batch.length; from += 2000) await tx.insert(changeSubmission).values(batch.slice(from, from + 2000).map((one) => ({ ...one, siteId, channel, accepted, code, rawResponseId, sentAt })));
  });
/** It was sent and nothing usable came back: nobody knows whether it was taken. */
const NOT_KNOWN: (string | null)[] = ["no_answer", "too_large", "not_understood"];

async function tellBing(siteId: string) {
  const source = await connected(siteId);
  if (!source || !(await bingIsFree(siteId, source)) || !(await countWaiting(siteId, "bing"))) return;
  const { left, store } = await readQuota(source).catch((error: unknown) => {
    if (error instanceof BingError) return refusedByBing(source, error.code);
    throw error;
  });
  if ((await db.transaction(store)) === "unusable") return;
  // Asked again: somebody may have switched it off meanwhile.
  const batch = await waitingFor(siteId, "bing", Math.min(left, MOST_FOR_BING));
  if (!batch.length) return;
  const { code, raw } = await submitUrls(keyOf(source), source.siteUrl, batch.map(({ url }) => url));
  await record(siteId, "bing", batch, { accepted: code === null, code }, raw && ((tx) => keep(tx, source, "submission", raw)));
  if (code) await refusedByBing(source, code);
}
async function refusedByBing(source: Source, code: BingError["code"]): Promise<never> {
  if (code === "too_many") await holdBack(source.siteId);
  // Whether a key without the right to submit can still read, the daily reading finds out.
  if (code === "bing_key_refused") await markLost(source, code);
  throw new StepError("unit", code);
}
/** No pause that Bing asked for, and the website stands there under the address at which it answers: of another one it takes nothing. */
const bingIsFree = async (siteId: string, { retryAt }: Source, now = new Date()) => (!retryAt || retryAt <= now) && (await bingOf(siteId)).matches;

async function tellIndexNow(siteId: string, signal: AbortSignal) {
  const [found] = await db.select({ setup: indexNow, displayUrl: site.displayUrl }).from(indexNow).innerJoin(site, eq(site.id, indexNow.siteId)).where(eq(indexNow.siteId, siteId));
  if (!found || !maySend(found.setup) || !(await countWaiting(siteId, "indexnow"))) return;
  const { setup: { key }, displayUrl } = found;
  const problem = await problemOfFile(displayUrl, key, signal);
  await db.update(indexNow).set({ problem, checkedAt: new Date() }).where(eq(indexNow.siteId, siteId));
  if (problem) throw new StepError("unit", problem);
  // Asked again: somebody may have switched it off meanwhile.
  const batch = await waitingFor(siteId, "indexnow");
  if (!batch.length) return;
  const { host } = new URL(displayUrl);
  const answer = await tell({ host, key, keyLocation: fileOf(displayUrl, key), urlList: batch.map(({ url }) => url) });
  const { raw } = answer;
  await record(siteId, "indexnow", batch, answer, raw && (async (tx) => (await tx.insert(rawResponse).values({ siteId, body: raw.packed, bytes: raw.bytes, about: { source: "indexnow", property: host, report: "submission" } }).returning({ id: rawResponse.id }))[0].id));
  if (answer.accepted) return;
  if (answer.code === "too_many") await db.update(indexNow).set({ retryAt: new Date(Date.now() + HOUR_MS) }).where(eq(indexNow.siteId, siteId));
  if (isStopped(answer.code)) await db.update(indexNow).set({ problem: answer.code }).where(eq(indexNow.siteId, siteId));
  throw new StepError("unit", answer.code!);
}
const maySend = ({ enabledAt, problem, retryAt }: typeof indexNow.$inferSelect, now = new Date()) => enabledAt !== null && !isStopped(problem) && (!retryAt || retryAt <= now);

const UNITS: Record<string, (context: StepContext) => ReturnType<StepDefinition["run"]>> = {
  sitemap: ({ siteId, signal }) => readAddresses(siteId, signal),
  indexnow: ({ siteId, signal }) => tellIndexNow(siteId, signal),
  bing: ({ siteId }) => tellBing(siteId),
};
/** Each channel is tried once in a run, and one that refuses leaves the other alone. */
export const SUBMISSION_STEPS: StepDefinition[] = [
  {
    key: "submit_changes",
    units: async ({ siteId }) => {
      const [[setup], source] = await Promise.all([db.select({ enabledAt: indexNow.enabledAt }).from(indexNow).where(eq(indexNow.siteId, siteId)), connected(siteId)]);
      const units = [...(setup?.enabledAt ? ["sitemap", "indexnow"] : []), ...(source?.submitSince ? ["bing"] : [])];
      if (!units.length) throw new StepError("skip", "not_connected");
      return units;
    },
    run: (unit, context) => UNITS[unit](context),
  },
];

/** Whether something waits that may be sent now. */
async function hasWork(siteId: string, now: Date) {
  const [[setup], source] = await Promise.all([db.select().from(indexNow).where(eq(indexNow.siteId, siteId)), connected(siteId)]);
  if (setup && maySend(setup, now) && (await countWaiting(siteId, "indexnow"))) return true;
  return !!source?.submitSince && (await bingIsFree(siteId, source, now)) && (await countWaiting(siteId, "bing")) > 0;
}

/** After a change on the website. */
export async function submitSoon(siteId: string, now = new Date()) {
  if (await hasWork(siteId, now)) await planRun(db, siteId, "submission", new Date(now.getTime() + TOGETHER_MS));
}

/** The hourly look: what still waits is tried again, and the sitemap is read for new addresses once a day. */
export async function planSubmissions(now = new Date()) {
  const planned = db.select({ id: runPlan.siteId }).from(runPlan).where(eq(runPlan.kind, "submission"));
  const sites = await db
    .select({ id: site.id, zone: site.timeZone, enabledAt: indexNow.enabledAt, last: sql`(select max(${run.createdAt}) from ${run} where ${run.siteId} = ${site.id} and ${run.kind} = 'submission')`.mapWith(run.createdAt) })
    .from(site).leftJoin(bingSource, eq(bingSource.siteId, site.id)).leftJoin(indexNow, eq(indexNow.siteId, site.id))
    .where(and(or(isNotNull(indexNow.enabledAt), isNotNull(bingSource.submitSince)), sql`${site.id} not in ${planned}`));
  for (const { id, zone, enabledAt, last } of sites) {
    if (await hasWork(id, now)) await planRun(db, id, "submission", new Date(Math.max(now.getTime(), (last?.getTime() ?? 0) + AGAIN_MS)));
    else if (enabledAt) await planRun(db, id, "submission", await nextMorning(id, "submission", zone, now, FROM));
  }
}

const SHOWN = 8;
/** What the screen shows: how each channel stands, how much waits, and the last batches. */
export async function submissionsOf(siteId: string, now = new Date()) {
  const [bing, [found], waitingBing, waitingIndexNow, last] = await Promise.all([
    bingOf(siteId),
    db.select({ setup: indexNow, displayUrl: site.displayUrl }).from(indexNow).innerJoin(site, eq(site.id, indexNow.siteId)).where(eq(indexNow.siteId, siteId)),
    countWaiting(siteId, "bing"),
    countWaiting(siteId, "indexnow"),
    db.select({ channel: changeSubmission.channel, accepted: changeSubmission.accepted, code: changeSubmission.code, sentAt: changeSubmission.sentAt, url: min(changeSubmission.url), addresses: count() }).from(changeSubmission).where(eq(changeSubmission.siteId, siteId)).groupBy(changeSubmission.channel, changeSubmission.accepted, changeSubmission.code, changeSubmission.sentAt).orderBy(desc(changeSubmission.sentAt)).limit(SHOWN),
  ]);
  const until = (retryAt: Date | null | undefined) => (retryAt && retryAt > now ? retryAt : null);
  return {
    bing: { ...bing, waiting: waitingBing, pausedUntil: until(bing.source?.retryAt), isQuotaUsed: bing.source?.quotaDay === 0 || bing.source?.quotaMonth === 0 },
    indexNow: found ? { ...found.setup, file: fileOf(found.displayUrl, found.setup.key), waiting: waitingIndexNow, pausedUntil: until(found.setup.retryAt), nextAll: nextAll(found.setup.allAt, now) } : null,
    last: last.map((one) => ({ ...one, isKnown: one.accepted || !NOT_KNOWN.includes(one.code) })),
  };
}
