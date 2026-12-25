import { and, count, desc, eq, gt, inArray, isNotNull, max, min, or, sql } from "drizzle-orm";
import { bingSourceOf } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { bingSource, changeSubmission, type Channel, indexNow, page, run, runPlan, site, siteChange, siteSource, sitemapAddress } from "@/platform/db/schema";
import { BingError, MOST_AT_ONCE as MOST_FOR_BING, submitUrls } from "@/platform/providers/bing";
import { MOST_AT_ONCE as MOST_FOR_INDEXNOW, tell } from "@/platform/providers/indexnow";
import { planRun } from "@/platform/runs/start-run";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { keyOf } from "./access";
import { fileOf, isOnHost, isStopped, problemOfFile, readAddresses } from "./indexnow";
import { nextMorning } from "./plan";
import { connected, holdBack, markLost, readQuota } from "./read";

// Tells Bing and IndexNow which pages changed. Nothing says "waiting" in the database: an address waits while its newest
// change is later than the one its last accepted submission told about, so a refusal or a silence changes nothing.

const HOUR_MS = 60 * 60_000;
/** What was left waiting (a quota, a silence) is tried again after this. */
const AGAIN_MS = 6 * HOUR_MS;
/** One look at the website finds the changes of several pages: they go together. */
const TOGETHER_MS = 2 * 60_000;
const FROM = "08:00";

export type Waiting = { url: string; pageId: string | null; covers: Date };

/** The addresses that changed and were not taken by this search engine yet, the oldest change first. None while it is switched off. */
export async function waitingFor(siteId: string, channel: Channel): Promise<Waiting[]> {
  const [about] = await db
    .select({ displayUrl: site.displayUrl, basePath: site.basePath, siteUrl: bingSource.siteUrl, submitSince: bingSource.submitSince, enabledAt: indexNow.enabledAt, allAt: indexNow.allAt })
    .from(site).leftJoin(bingSource, eq(bingSource.siteId, site.id)).leftJoin(indexNow, eq(indexNow.siteId, site.id)).where(eq(site.id, siteId));
  const since = channel === "bing" ? about?.submitSince : about?.enabledAt;
  if (!since) return [];
  const [changed, listed, told] = await Promise.all([
    // The quota of Bing is small: it goes to the pages that sell.
    db.select({ pageId: page.id, address: page.address, covers: max(siteChange.at) }).from(siteChange).innerJoin(page, eq(page.id, siteChange.pageId)).where(and(eq(siteChange.siteId, siteId), gt(siteChange.at, since), channel === "bing" ? inArray(page.kind, ["offer", "pricing"]) : undefined)).groupBy(page.id),
    channel === "bing" ? [] : db.select().from(sitemapAddress).where(and(eq(sitemapAddress.siteId, siteId), about.allAt ? undefined : eq(sitemapAddress.isNew, true))),
    db.select({ url: changeSubmission.url, covers: max(changeSubmission.covers) }).from(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, channel), eq(changeSubmission.accepted, true))).groupBy(changeSubmission.url),
  ]);
  const isOurs = (url: string) => (channel === "bing" ? url.startsWith(about.siteUrl!) : isOnHost(url, about));
  const found = new Map<string, Waiting>();
  const add = (one: Waiting) => {
    const other = found.get(one.url);
    if (isOurs(one.url)) found.set(one.url, { url: one.url, pageId: one.pageId ?? other?.pageId ?? null, covers: other && other.covers > one.covers ? other.covers : one.covers });
  };
  for (const { url, isNew, seenAt } of listed) add({ url, pageId: null, covers: isNew && (!about.allAt || seenAt > about.allAt) ? seenAt : about.allAt! });
  for (const { pageId, address, covers } of changed) add({ url: new URL(address, about.displayUrl).href, pageId, covers: covers! });
  const last = new Map(told.map(({ url, covers }) => [url, covers!]));
  return [...found.values()].filter(({ url, covers }) => !last.has(url) || covers > last.get(url)!).sort((a, b) => a.covers.getTime() - b.covers.getTime() || a.url.localeCompare(b.url));
}

/** What came of one batch. An answer is a fact whoever holds the run, so it is stored at once. */
const record = (siteId: string, channel: Channel, batch: Waiting[], { accepted, code }: { accepted: boolean; code: string | null }) =>
  db.transaction(async (tx) => {
    const sentAt = new Date();
    await tx.delete(changeSubmission).where(and(eq(changeSubmission.siteId, siteId), eq(changeSubmission.channel, channel), eq(changeSubmission.accepted, false)));
    for (let from = 0; from < batch.length; from += 2000) await tx.insert(changeSubmission).values(batch.slice(from, from + 2000).map((one) => ({ ...one, siteId, channel, accepted, code, sentAt })));
  });

async function tellBing(siteId: string) {
  const source = await connected(siteId);
  if (!source || (source.retryAt && source.retryAt > new Date()) || !(await waitingFor(siteId, "bing")).length) return;
  let batch: Waiting[] = [];
  try {
    const { left, store } = await readQuota(source);
    if ((await db.transaction(store)) === "unusable") return;
    // Asked again: somebody may have switched it off meanwhile.
    batch = (await waitingFor(siteId, "bing")).slice(0, Math.min(left, MOST_FOR_BING));
    if (!batch.length) return;
    await submitUrls(keyOf(source), source.siteUrl, batch.map(({ url }) => url));
  } catch (error) {
    if (!(error instanceof BingError)) throw error;
    if (batch.length) await record(siteId, "bing", batch, { accepted: false, code: error.code });
    if (error.code === "too_many") await holdBack(siteId);
    // Whether a key without the right to submit can still read, the daily reading finds out.
    if (error.code === "bing_key_refused") await markLost(source, error.code);
    throw new StepError("unit", error.code);
  }
  await record(siteId, "bing", batch, { accepted: true, code: null });
}

async function tellIndexNow(siteId: string, signal: AbortSignal) {
  const [found] = await db.select({ setup: indexNow, displayUrl: site.displayUrl }).from(indexNow).innerJoin(site, eq(site.id, indexNow.siteId)).where(eq(indexNow.siteId, siteId));
  if (!found || !maySend(found.setup) || !(await waitingFor(siteId, "indexnow")).length) return;
  const { setup: { key }, displayUrl } = found;
  const problem = await problemOfFile(displayUrl, key, signal);
  await db.update(indexNow).set({ problem, checkedAt: new Date() }).where(eq(indexNow.siteId, siteId));
  if (problem) throw new StepError("unit", problem);
  // Asked again: somebody may have switched it off meanwhile.
  const batch = (await waitingFor(siteId, "indexnow")).slice(0, MOST_FOR_INDEXNOW);
  if (!batch.length) return;
  const answer = await tell({ host: new URL(displayUrl).host, key, keyLocation: fileOf(displayUrl, key), urlList: batch.map(({ url }) => url) });
  await record(siteId, "indexnow", batch, answer);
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
  if (setup && maySend(setup, now) && (await waitingFor(siteId, "indexnow")).length) return true;
  return !!source && (!source.retryAt || source.retryAt <= now) && (await waitingFor(siteId, "bing")).length > 0;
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
export async function submissionsOf(siteId: string) {
  const [source, [connection], [setup], waitingBing, waitingIndexNow, last] = await Promise.all([
    bingSourceOf(siteId),
    db.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing"))),
    db.select({ setup: indexNow, displayUrl: site.displayUrl }).from(indexNow).innerJoin(site, eq(site.id, indexNow.siteId)).where(eq(indexNow.siteId, siteId)),
    waitingFor(siteId, "bing"),
    waitingFor(siteId, "indexnow"),
    db.select({ channel: changeSubmission.channel, accepted: changeSubmission.accepted, code: changeSubmission.code, sentAt: changeSubmission.sentAt, url: min(changeSubmission.url), addresses: count() }).from(changeSubmission).where(eq(changeSubmission.siteId, siteId)).groupBy(changeSubmission.channel, changeSubmission.accepted, changeSubmission.code, changeSubmission.sentAt).orderBy(desc(changeSubmission.sentAt)).limit(SHOWN),
  ]);
  return { source, isConnected: connection?.state === "connected", indexNow: setup ? { ...setup.setup, file: fileOf(setup.displayUrl, setup.setup.key) } : null, waiting: { bing: waitingBing.length, indexnow: waitingIndexNow.length }, last };
}
