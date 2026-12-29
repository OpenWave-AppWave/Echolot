import { generateKeyPairSync, randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { and, count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { analyticsRow, googleSource, page, pageInspection, rawResponse, run, runPlan, runStep, searchRow, siteSource } from "@/platform/db/schema";
import { inspectionsOf, isAlert } from "@/platform/db/inspections";
import { executeRun } from "@/platform/runs/execute-run";
import { type Behaviour, startFakeGoogle } from "@/test/google/server";
import { newMember, newSite } from "@/test/sites";
import { chooseProperty } from "./access";
import { isAiSource } from "./analytics";
import { addDays, dayIn } from "@/lib/days";
import { holds } from "./inspect";
import { scopeFor } from "./scope";
import { CAP } from "./source";
import { GOOGLE_STEPS } from "./steps";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const KEY = JSON.stringify({ type: "service_account", client_email: "echolot@example.iam.gserviceaccount.com", private_key: privateKey });
/** The last day of the fake's data: three days ago. */
const UNTIL = addDays(dayIn(new Date(), "UTC"), -3);

let fake: Awaited<ReturnType<typeof startFakeGoogle>>;
beforeAll(async () => {
  fake = await startFakeGoogle();
});
beforeEach(() => {
  vi.stubEnv("GOOGLE_TEST_URL", fake.url);
  vi.stubEnv("GOOGLE_SERVICE_ACCOUNT", KEY);
  fake.control({ reset: true });
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

/** A site with both sources connected, seen by the service account. */
async function connected({ timeZone = "Europe/Warsaw", ...behaviour }: Behaviour & { timeZone?: string } = {}) {
  const host = `sync-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { displayUrl: `https://www.${host}/` });
  const service = { sites: [`sc-domain:${host}`], properties: [{ id: "111", name: "Serwis", uri: `https://${host}`, timeZone }] };
  fake.control({ service, days: 40, until: UNTIL, ...behaviour });
  const by = await newMember();
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${host}` }, by)).toEqual({ ok: true });
  expect(await chooseProperty(id, "ga4", { property: "properties/111" }, by)).toEqual({ ok: true });
  return { id, host, service };
}

const newRun = async (siteId: string) => (await db.insert(run).values({ siteId, kind: "google" }).returning({ id: run.id }))[0].id;
const execute = (runId: string) => executeRun(runId, { google: GOOGLE_STEPS }, new AbortController().signal, { tries: 1, firstPauseMs: 1 });
async function read(siteId: string) {
  const id = await newRun(siteId);
  await execute(id);
  return state(id);
}
async function state(runId: string) {
  const [[about], steps] = await Promise.all([db.select().from(run).where(eq(run.id, runId)), db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(runStep.position)]);
  return { id: runId, status: about.status, steps: Object.fromEntries(steps.map((one) => [one.key, one])) };
}
const source = async (siteId: string, kind: "gsc" | "ga4") => (await db.select().from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind))))[0];
const stateOf = async (siteId: string, kind: "gsc" | "ga4") => (await db.select().from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind))))[0];
const searchCounts = async (siteId: string) =>
  Object.fromEntries((await db.select({ of: sql<string>`${searchRow.scope} || ':' || ${searchRow.grain}`, n: count() }).from(searchRow).where(eq(searchRow.siteId, siteId)).groupBy(searchRow.scope, searchRow.grain)).map(({ of, n }) => [of, n]));

it("[F9.5] the history of Search Console is read with the AI scope, kept raw, and the next reading is planned for the morning", async () => {
  const { id, host } = await connected();
  // Connecting plans a reading at once.
  expect((await db.select().from(runPlan).where(eq(runPlan.siteId, id)))[0].startsAt.getTime()).toBeLessThan(Date.now() + 1000);
  await db.delete(runPlan).where(eq(runPlan.siteId, id));
  const done = await read(id);
  expect(done.status).toBe("done");
  expect(await searchCounts(id)).toEqual({ "all:total": 40, "all:page": 80, "all:query": 120, "all:page_query": 120, "all:country": 40, "all:device": 40, "ai:total": 40, "ai:page": 80, "ai:country": 40, "ai:device": 40 });
  expect(await source(id, "gsc")).toMatchObject({ dataUntil: UNTIL, sync: { history: true, sitemaps: [{ path: `https://${host}/sitemap.xml`, warnings: 1 }] } });
  expect((await stateOf(id, "gsc")).lastSuccessAt).not.toBeNull();
  expect((await db.select({ n: count() }).from(rawResponse).where(eq(rawResponse.siteId, id)))[0].n).toBeGreaterThan(100);
  const [plan] = await db.select().from(runPlan).where(eq(runPlan.siteId, id));
  expect(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit" }).format(plan.startsAt)).toMatch(/^\d\d:00$/);
  expect(plan.startsAt.getTime()).toBeGreaterThan(Date.now());

  // The next reading takes only the last days and doubles nothing.
  const before = fake.asked.length;
  expect((await read(id)).status).toBe("done");
  expect(fake.asked.length - before).toBeLessThan(60);
  expect((await searchCounts(id))["all:total"]).toBe(40);
});

it("[F9.5] pages with queries are paged past 25,000 rows", async () => {
  const { id } = await connected({ bulk: 25_001, days: 1 });
  expect((await read(id)).status).toBe("done");
  expect((await searchCounts(id))["all:page_query"]).toBe(25_004);
}, 90_000);

it("[F9.5] a limit used up in the middle of the history stops the reading, which goes on without loss or doubles", async () => {
  const whole = await connected();
  await read(whole.id);
  const expected = await searchCounts(whole.id);

  const { id } = await connected({ quotaAfter: 60 });
  const stopped = await read(id);
  expect(stopped.status).toBe("running");
  expect(stopped.steps.read_search).toMatchObject({ status: "running", errorCode: "too_many" });
  expect((await source(id, "gsc")).retryAt!.getTime()).toBeGreaterThan(Date.now());
  expect((await source(id, "gsc")).sync.history).toBeUndefined();
  expect((await stateOf(id, "gsc")).state).toBe("connected");
  const partly = stopped.steps.read_search.done;
  expect(partly).toBeGreaterThan(0);

  // While Google asked for time, nothing is asked of it.
  fake.control({ quotaAfter: null });
  const asked = fake.asked.length;
  await execute(stopped.id);
  expect(fake.asked.slice(asked).filter((one) => one.includes("searchAnalytics"))).toEqual([]);

  await db.update(googleSource).set({ retryAt: null }).where(eq(googleSource.siteId, id));
  await execute(stopped.id);
  expect((await state(stopped.id)).status).toBe("done");
  expect(await searchCounts(id)).toEqual(expected);
});

it("[F9.5] the AI scope without rows is read and leaves none; long addresses and queries are stored", async () => {
  const long = `${"a".repeat(3000)} <script>alert(1)</script>`;
  const { id } = await connected({ noAiRows: true, queries: [long, "b\u0000c"], days: 3 });
  expect((await read(id)).status).toBe("done");
  const counts = await searchCounts(id);
  expect(counts["ai:total"]).toBeUndefined();
  expect(counts["all:query"]).toBe(6);
  const rows = await db.select().from(searchRow).where(and(eq(searchRow.siteId, id), eq(searchRow.grain, "query"), eq(searchRow.day, UNTIL)));
  expect(rows.map(({ keys }) => keys[0]).sort()).toEqual([long, "bc"].sort());
});

it("[F9.4] sessions from assistants are those of the app's own expression, Perplexity too, on the property's days", async () => {
  for (const source of ["chatgpt.com", "chat.openai.com", "perplexity.ai", "www.perplexity.ai", "gemini.google.com", "claude.ai"]) expect(isAiSource(source), source).toBe(true);
  for (const source of ["google", "google.com", "(direct)", "chat.openai.org"]) expect(isAiSource(source), source).toBe(false);

  const { id } = await connected({ timeZone: "Pacific/Auckland", days: 5 });
  expect((await read(id)).status).toBe("done");
  const rows = await db.select().from(analyticsRow).where(and(eq(analyticsRow.siteId, id), eq(analyticsRow.day, UNTIL)));
  expect(rows.filter(({ report }) => report === "ai").map(({ source, sessions, page }) => [source, sessions, page]).sort()).toEqual([["chatgpt.com", 2, "/cennik"], ["perplexity.ai", 1, "/"]]);
  expect(rows.filter(({ report }) => report === "all")).toMatchObject([{ sessions: 22 }]);
  expect(rows.filter(({ report }) => report === "direct")).toMatchObject([{ sessions: 5 }]);
  expect(await source(id, "ga4")).toMatchObject({ timeZone: "Pacific/Auckland", dataUntil: UNTIL, sync: { history: true, keyEvents: ["generate_lead", "phone_click"] } });
});

it("[F7.8] a property without key events is read with none, so that the page can say which to add", async () => {
  const { id } = await connected({ noKeyEvents: true, days: 3 });
  await read(id);
  expect((await source(id, "ga4")).sync.keyEvents).toEqual([]);
  expect((await db.select().from(analyticsRow).where(and(eq(analyticsRow.siteId, id), eq(analyticsRow.report, "key_event"))))).toEqual([]);
});

it("another property starts from nothing", async () => {
  const { id, host, service } = await connected({ days: 3 });
  await read(id);
  fake.control({ service: { ...service, sites: [...service.sites, `https://www.${host}/`] } });
  expect(await chooseProperty(id, "gsc", { property: `https://www.${host}/` }, await newMember())).toEqual({ ok: true });
  fake.control({ days: 2 });
  await read(id);
  expect((await searchCounts(id))["all:total"]).toBe(2);
});

it("a lost access in the middle marks the source and nothing of the provider", async () => {
  const { id } = await connected({ days: 3 });
  fake.control({ service: { sites: [], properties: [] } });
  const done = await read(id);
  expect(done.steps.read_search).toMatchObject({ status: "failed", errorCode: "google_no_access", provider: null });
  expect(await stateOf(id, "gsc")).toMatchObject({ state: "needs_attention", lastErrorCode: "google_no_access" });
  expect((await source(id, "gsc")).watchUntil!.getTime()).toBeGreaterThan(Date.now());
});

it("[F8.5] studied pages are inspected once a day; a page out of the index is counted for the alert", async () => {
  expect(holds("https://www.firma.example/pl/", new URL("https://www.firma.example/oferta"))).toBe(false);
  expect(holds("sc-domain:firma.example", new URL("https://sklep.firma.example/x"))).toBe(true);
  expect(holds("sc-domain:firma.example", new URL("https://innafirma.example/"))).toBe(false);

  const { id } = await connected({ outOfIndex: ["/cennik"], days: 2 });
  await db.insert(page).values([{ siteId: id, address: "/", studied: true }, { siteId: id, address: "/cennik", kind: "offer", studied: true }, { siteId: id, address: "/blog", studied: false }]);
  expect((await read(id)).status).toBe("done");
  expect((await db.select().from(pageInspection).where(eq(pageInspection.siteId, id))).map(({ verdict }) => verdict).sort()).toEqual(["NEUTRAL", "PASS"]);
  expect((await inspectionsOf(id)).filter((one) => isAlert(one)).map(({ address }) => address)).toEqual(["/cennik"]);
  const inspections = () => fake.asked.filter((one) => one.includes("index:inspect")).length;
  const before = inspections();
  await read(id);
  expect(inspections()).toBe(before);
  // Nothing was asked to be indexed: there is no such call.
  expect(fake.asked.filter((one) => /indexing|publish/i.test(one))).toEqual([]);
});

it("[F8.5] the limit of inspections stops them until later", async () => {
  const { id } = await connected({ days: 1 });
  await db.insert(page).values({ siteId: id, address: "/", studied: true });
  await read(id);
  await db.delete(pageInspection).where(eq(pageInspection.siteId, id));
  await db.update(googleSource).set({ retryAt: new Date(Date.now() + 60_000) }).where(eq(googleSource.siteId, id));
  const asked = fake.asked.length;
  const held = await read(id);
  expect(held.steps.read_index).toMatchObject({ status: "running", errorCode: "too_many" });
  expect(fake.asked.slice(asked).filter((one) => one.includes("index:inspect"))).toEqual([]);
});

/** Every raw answer of a site, unpacked, in one text. */
const rawOf = async (siteId: string) => (await db.select().from(rawResponse).where(eq(rawResponse.siteId, siteId))).map(({ body, about }) => ({ about, text: gunzipSync(body).toString("utf8") }));

it("a property wider than the site gives nothing of another host: no row and no raw answer", async () => {
  const parent = `wide-${randomBytes(4).toString("hex")}.example`;
  const host = `blog.${parent}`;
  const { id } = await newSite(host);
  const service = { sites: [`sc-domain:${parent}`], properties: [{ id: "111", name: "Serwis", uri: `https://${host}`, timeZone: "Europe/Warsaw" }] };
  fake.control({ service, days: 3, otherHosts: [`https://${host}`, `https://shop.${parent}`, `https://${parent}`] });
  const by = await newMember();
  expect(await chooseProperty(id, "gsc", { property: `sc-domain:${parent}` }, by)).toEqual({ ok: true });
  expect(await chooseProperty(id, "ga4", { property: "properties/111" }, by)).toEqual({ ok: true });
  expect((await read(id)).status).toBe("done");

  const [search, analytics, raws, gsc] = await Promise.all([db.select().from(searchRow).where(eq(searchRow.siteId, id)), db.select().from(analyticsRow).where(eq(analyticsRow.siteId, id)), rawOf(id), source(id, "gsc")]);
  expect(search.length).toBeGreaterThan(0);
  expect(analytics.filter(({ report }) => report === "key_event").length).toBeGreaterThan(0);
  const all = JSON.stringify([search, analytics, raws, gsc.sync]);
  expect(all).toContain(host);
  expect(all).not.toContain(`shop.${parent}`);
  // Neither the parent domain's own pages nor sessions of the other websites.
  expect(all).not.toContain(`//${parent}`);
  expect(all).not.toContain("/u-shop");
  expect(all).not.toContain(`/u-${parent}`);
  // Each answer says what was asked, so that it can be computed again.
  for (const { about } of raws) expect(about).toMatchObject({ property: expect.any(String), report: expect.any(String), source: expect.stringMatching(/gsc|ga4/) });
  expect(raws.map(({ about }) => about!.report)).toEqual(expect.arrayContaining(["all:page_query", "ai:total", "key_events", "ai", "sitemaps"]));
}, 60_000);

it("a site under a path asks for its own pages only", () => {
  const { page, only, hostOf } = scopeFor("firma.example", "/pl");
  const asked = (address: string) => new RegExp(page).test(address);
  expect([asked("https://firma.example/pl"), asked("http://www.firma.example/pl/oferta?a=1"), asked("https://firma.example/plan"), asked("https://sklep.firma.example/pl/"), asked("https://firma.example.evil.test/pl")]).toEqual([true, true, false, false, false]);
  expect(only.map(({ field }) => field)).toEqual(["hostName", "landingPage"]);
  expect(new RegExp(`^(?:${only[1].regexp})$`).test("/plan")).toBe(false);
  expect(hostOf("https://www.firma.example/sitemap.xml")).toBe(true);
  expect(scopeFor("firma.example", "").only).toHaveLength(1);
});

it("a report with more rows than are kept is cut, and that is noted", async () => {
  const kept = CAP.rows;
  CAP.rows = 4;
  try {
    const { id } = await connected({ days: 3 });
    expect((await read(id)).status).toBe("done");
    const search = await db.select().from(searchRow).where(and(eq(searchRow.siteId, id), eq(searchRow.grain, "query"), eq(searchRow.scope, "all")));
    // 9 rows were there for the days of one month, at most 4 of them a month are kept.
    expect(search.length).toBeLessThan(9);
    expect((await source(id, "gsc")).sync.cut?.some((unit) => unit.endsWith(":all:query"))).toBe(true);
    expect((await source(id, "ga4")).sync.cut?.some((unit) => unit.endsWith(":ai"))).toBe(true);
    expect((await source(id, "gsc")).sync.history).toBe(true);
  } finally {
    CAP.rows = kept;
  }
});

it("an answer too large to take is asked for in smaller pages, and under the smallest the report is noted as cut", async () => {
  const { id } = await connected({ days: 3 });
  fake.control({ largeOver: 1000 });
  expect((await read(id)).status).toBe("done");
  expect((await source(id, "ga4")).sync.cut ?? []).toEqual([]);
  expect((await db.select().from(searchRow).where(eq(searchRow.siteId, id))).length).toBeGreaterThan(0);
  const other = await connected({ days: 3 });
  fake.control({ largeOver: 0 });
  expect((await read(other.id)).status).toBe("done");
  expect((await source(other.id, "gsc")).sync).toMatchObject({ history: true });
  expect((await source(other.id, "gsc")).sync.cut?.length).toBeGreaterThan(0);
});

const searches = () => fake.asked.filter((one) => one.includes("searchAnalytics")).length;
/** The run is given up, as one whose step failed; the next day's run starts. */
const giveUp = (runId: string) => db.update(run).set({ status: "failed" }).where(eq(run.id, runId));

it("[F9.5] a month that was stored is not read again because a later one failed", async () => {
  const whole = await connected();
  const start = searches();
  await read(whole.id);
  const total = searches() - start;

  const { id } = await connected({ quotaAfter: 60 });
  const stopped = await read(id);
  const stored = stopped.steps.read_search.done;
  await giveUp(stopped.id);
  await db.update(googleSource).set({ retryAt: null }).where(eq(googleSource.siteId, id));
  fake.control({ quotaAfter: null });
  const again = searches();
  expect((await read(id)).status).toBe("done");
  // Only the month that was under way and the months after it.
  expect(searches() - again).toBeLessThan(total - stored / 2);
  expect(await searchCounts(id)).toEqual(await searchCounts(whole.id));
});

it("a property chosen anew while the history waits is read whole: the stopped reading does not call it read", async () => {
  const { id, host, service } = await connected({ quotaAfter: 60 });
  const stopped = await read(id);
  fake.control({ quotaAfter: null, service: { ...service, sites: [...service.sites, `https://www.${host}/`] } });
  expect(await chooseProperty(id, "gsc", { property: `https://www.${host}/` }, await newMember())).toEqual({ ok: true });
  await db.update(googleSource).set({ retryAt: null }).where(eq(googleSource.siteId, id));
  await execute(stopped.id);
  const ended = await state(stopped.id);
  expect(ended.steps.read_search).toMatchObject({ status: "failed", errorCode: "property_changed" });
  expect((await source(id, "gsc")).sync.history).toBeUndefined();
});
