import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { addDays } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { bingFeedsOf, bingPagesOf, bingSourceOf, bingState } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { bingCrawl, bingPage, bingRow, bingSource, page, rawResponse, run, runEvent, runPlan, runResult, runStep, siteSource } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { encryptSecret } from "@/platform/secrets/secrets";
import { type Behaviour, netDate, startFakeBing } from "@/test/bing/server";
import { newMember, newSite } from "@/test/sites";
import { bingOf } from "./access";
import { planBing } from "./plan";
import { BING_STEPS } from "./read";
import { bingTraffic, bingVisits } from "./view";

const KEY = "invented-bing-key";
const NOW = new Date("2026-12-25T12:00:00Z");
/** The first day of the last whole week. */
const WEEK = "2026-12-14";

let fake: Awaited<ReturnType<typeof startFakeBing>>;
beforeAll(async () => {
  fake = await startFakeBing();
});
beforeEach(() => {
  vi.stubEnv("BING_TEST_URL", fake.url);
  fake.control({ reset: true });
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

async function connected(behaviour: Behaviour = {}, pages = ["/", "/cennik"]) {
  const host = `bing-${randomBytes(4).toString("hex")}.example`;
  const siteUrl = `https://www.${host}/`;
  const { id } = await newSite(host, { displayUrl: siteUrl, timeZone: "Europe/Warsaw", confirmedAt: new Date() });
  fake.control({ keys: { [KEY]: [{ url: siteUrl, verified: true }] }, week: WEEK, ...behaviour });
  await db.insert(bingSource).values({ siteId: id, siteUrl, sealedKey: encryptSecret(KEY, { table: "bing_source", row: id, field: "sealed_key", context: [fake.url] }), confirmedAt: new Date(), confirmedBy: await newMember() });
  await db.insert(siteSource).values({ siteId: id, kind: "bing", state: "connected" });
  if (pages.length) await db.insert(page).values(pages.map((address) => ({ siteId: id, address, studied: true })));
  return { id, siteUrl };
}
async function read(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "bing" }).returning();
  await executeRun(id, { bing: BING_STEPS }, new AbortController().signal, { tries: 1, firstPauseMs: 1 });
  const [[about], [step]] = await Promise.all([db.select().from(run).where(eq(run.id, id)), db.select().from(runStep).where(eq(runStep.runId, id))]);
  return { id, status: about.status, step };
}
const state = async (siteId: string) => (await db.select().from(siteSource).where(eq(siteSource.siteId, siteId)))[0];
const raws = (siteId: string) => db.select().from(rawResponse).where(eq(rawResponse.siteId, siteId));

it("[F9.5] the weeks, the visits, the quota and each studied page are read, every answer is kept, and reading again doubles nothing", async () => {
  const { id, siteUrl } = await connected();
  expect((await read(id)).status).toBe("done");
  const count = async () => ({ rows: (await db.select().from(bingRow).where(eq(bingRow.siteId, id))).length, days: (await db.select().from(bingCrawl).where(eq(bingCrawl.siteId, id))).length, pages: (await db.select().from(bingPage).where(eq(bingPage.siteId, id))).length });
  // Nine weeks of two queries and two pages.
  expect(await count()).toEqual({ rows: 36, days: 30, pages: 2 });
  expect((await db.select().from(bingSource).where(eq(bingSource.siteId, id)))[0]).toMatchObject({ dataUntil: WEEK, quotaDay: 10, quotaMonth: 200 });
  expect(await state(id)).toMatchObject({ state: "connected", lastSuccessAt: expect.any(Date) });
  const kept = await raws(id);
  expect(kept.map(({ about }) => about!.report).sort()).toEqual([`address:${siteUrl}`, `address:${siteUrl}cennik`, "crawl", "pages", "queries", "quota", "sitemaps"]);
  expect(kept.every(({ about }) => about!.source === "bing" && about!.property === siteUrl)).toBe(true);
  // A page is asked about once a day; the number of a week that Bing completed later replaces the first one.
  fake.control({ reset: true });
  fake.control({ keys: { [KEY]: [{ url: siteUrl, verified: true }] }, answers: { GetQueryStats: [{ Date: netDate(WEEK), Query: "naprawa ekspresu cena", Clicks: 4, Impressions: 50 }] }, week: WEEK });
  expect((await read(id)).status).toBe("done");
  expect(await count()).toEqual({ rows: 35, days: 30, pages: 2 });
  expect(fake.asked.some((one) => one.startsWith("GET GetUrlInfo"))).toBe(false);
  expect((await bingTraffic(id, NOW))!.price.now).toEqual({ value: 80, weeks: 4 });
});

it("[F9.5] whole weeks are compared with the four before; a week without rows is a gap, a query off the list is no data, no average place is kept", async () => {
  const row = (day: string, Query: string, Impressions: number) => ({ Date: netDate(day), Query, Clicks: 1, Impressions, AvgImpressionPosition: 4 });
  const { id } = await connected({ answers: { GetQueryStats: [
    // This week still goes on, so it is not shown.
    row(addDays(WEEK, 7), "naprawa ekspresu cena", 900),
    row(WEEK, "naprawa ekspresu cena", 10), row(WEEK, "serwis", 7), row(addDays(WEEK, -14), "serwis", 5), row(addDays(WEEK, -28), "serwis", 3),
  ], GetPageStats: [] } });
  await read(id);
  const data = (await bingTraffic(id, NOW))!;
  expect(data).toMatchObject({ last: WEEK, from: addDays(WEEK, -21), missing: 2, impressions: { now: { value: 22, weeks: 2 }, before: { value: 3, weeks: 1 } }, price: { now: { value: 10, weeks: 2 }, before: null }, pages: [] });
  expect(data.weeks.map(({ day, impressions }) => [day, impressions])).toEqual([[addDays(WEEK, -28), 3], [addDays(WEEK, -14), 5], [WEEK, 17]]);
  expect(data.queries).toEqual([{ key: "serwis", impressions: 12, clicks: 2, before: 3 }, { key: "naprawa ekspresu cena", impressions: 10, clicks: 1, before: null }]);
  expect(Object.keys(bingRow)).not.toContain("position");
  expect(await bingTraffic((await connected()).id, NOW)).toBeNull();
});

it("[F8.4] each page is unknown, not visited, visited or answered with an error; silence is no data", async () => {
  const { id } = await connected({ unknown: ["/nowa"], unvisited: ["/oferta"], broken: ["/stara"], silent: ["/cicho"] }, ["/", "/nowa", "/oferta", "/stara", "/cicho"]);
  const done = await read(id);
  expect(done.status).toBe("done");
  expect(Object.fromEntries((await bingPagesOf(id)).map((one) => [one.address, bingState(one)]))).toEqual({ "/": "visited", "/nowa": "unknown", "/oferta": "unvisited", "/stara": "refused", "/cicho": null });
  const [stored] = await db.select({ raw: rawResponse.body }).from(bingPage).innerJoin(rawResponse, eq(rawResponse.id, bingPage.rawResponseId)).where(eq(bingPage.siteId, id)).limit(1);
  expect(gunzipSync(stored.raw).toString()).toContain("LastCrawledDate");
});

it("[F8.4] an error about one page leaves the others and the connection; an address outside the connected one is not asked about", async () => {
  const { id } = await connected({ pageError: 14 });
  expect((await read(id)).step).toMatchObject({ errorCode: "bing_no_access", done: 5 });
  expect((await state(id)).state).toBe("connected");
  expect((await bingPagesOf(id)).map(bingState)).toEqual([null, null]);
  const other = await connected();
  await db.update(bingSource).set({ siteUrl: other.siteUrl.replace("www.", "") }).where(eq(bingSource.siteId, other.id));
  fake.control({ keys: { [KEY]: [{ url: other.siteUrl.replace("www.", ""), verified: true }] } });
  await read(other.id);
  expect(await db.select().from(bingPage).where(eq(bingPage.siteId, other.id))).toEqual([]);
});

it("[F8.4] the sitemaps submitted in Bing replace those read before, and none is an answer with its time", async () => {
  const { id, siteUrl } = await connected({}, []);
  expect((await bingSourceOf(id))!.feedsReadAt).toBeNull();
  await read(id);
  expect(await bingFeedsOf(id)).toMatchObject([{ url: `${siteUrl}sitemap.xml`, status: "Success", urls: 14 }]);
  fake.control({ answers: { GetFeeds: [] } });
  await read(id);
  expect(await bingFeedsOf(id)).toEqual([]);
  expect((await bingSourceOf(id))!.feedsReadAt).toBeInstanceOf(Date);
});

it("[F9.5] the visits of the robot are summed for 28 days, with one figure of the index for the whole website", async () => {
  const { id } = await connected();
  await read(id);
  expect(await bingVisits(id)).toMatchObject({ last: addDays(WEEK, 6), crawled: 28 * 8, errors: 28, known: { known: 14 } });
});

it("[F1.2] a revoked key marks this site alone and is not asked with again; the key is in no table and no log", async () => {
  const said: string[] = [];
  for (const how of ["log", "error", "warn"] as const) vi.spyOn(console, how).mockImplementation((...all) => void said.push(all.map(String).join(" ")));
  const [{ id }, other] = [await connected(), await connected()];
  fake.control({ revoked: [KEY] });
  const lost = await read(id);
  expect(lost.step).toMatchObject({ errorCode: "bing_key_refused" });
  expect(await state(id)).toMatchObject({ state: "needs_attention", lastErrorCode: "bing_key_refused" });
  expect((await state(other.id)).state).toBe("connected");
  const asked = fake.asked.length;
  expect((await read(id)).step.errorCode).toBe("not_connected");
  expect(fake.asked).toHaveLength(asked);
  for (const table of [run, runStep, runEvent, runResult, rawResponse, siteSource, bingSource, runPlan]) expect(JSON.stringify(await db.select().from(table))).not.toContain(KEY);
  expect(said.join("\n")).not.toContain(KEY);
  vi.restoreAllMocks();
});

it("[F9.5] while Bing asks for time nothing is asked of it", async () => {
  const { id } = await connected({ error: 4 });
  expect((await read(id)).status).toBe("running");
  expect((await db.select().from(bingSource).where(eq(bingSource.siteId, id)))[0].retryAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
  const asked = fake.asked.length;
  await db.update(run).set({ status: "done" }).where(eq(run.siteId, id));
  await read(id);
  expect(fake.asked).toHaveLength(asked);
});

it("[F9.5] one reading a day is planned for the morning where the site is, only where Bing is connected", async () => {
  const [{ id }, { id: without }] = [await connected(), await newSite(`bez-${randomBytes(4).toString("hex")}.example`, { confirmedAt: new Date() })];
  const plan = async (siteId: string) => (await db.select().from(runPlan).where(eq(runPlan.siteId, siteId)))[0]?.startsAt;
  const night = localInstant("2026-12-25", "03:00", "Europe/Warsaw");
  await planBing(night);
  expect(await plan(id)).toEqual(localInstant("2026-12-25", "07:30", "Europe/Warsaw"));
  expect(await plan(without)).toBeUndefined();
  expect(await state(without)).toMatchObject({ kind: "bing", state: "not_connected" });
  await db.delete(runPlan).where(eq(runPlan.siteId, id));
  await db.insert(run).values({ siteId: id, kind: "bing", status: "done", createdAt: night });
  await planBing(localInstant("2026-12-25", "12:00", "Europe/Warsaw"));
  expect(await plan(id)).toEqual(localInstant("2026-12-26", "07:30", "Europe/Warsaw"));
});

it("[F9.5] Bing with no queries and no pages is a reading that happened, and the card says so", async () => {
  const { id } = await connected({ answers: { GetQueryStats: [], GetPageStats: [] } });
  expect((await read(id)).status).toBe("done");
  expect((await db.select().from(bingSource).where(eq(bingSource.siteId, id)))[0].dataUntil).toBeNull();
  expect(await bingOf(id)).toMatchObject({ state: "connected", readAt: expect.any(Date) });
  expect(await bingTraffic(id, NOW)).toBeNull();
});
