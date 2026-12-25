import { generateKeyPairSync, randomBytes } from "node:crypto";
import { and, count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { analyticsRow, googleSource, page, pageInspection, rawResponse, run, runPlan, runStep, searchRow, siteSource } from "@/platform/db/schema";
import { pagesOutOfIndex } from "@/platform/db/inspections";
import { executeRun } from "@/platform/runs/execute-run";
import { type Behaviour, startFakeGoogle } from "@/test/google/server";
import { newMember, newSite } from "@/test/sites";
import { chooseProperty } from "./access";
import { isAiSource } from "./analytics";
import { addDays, dayIn } from "./days";
import { holds } from "./inspect";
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
  fake.control({ service, days: 40, ...behaviour });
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
  const { id } = await connected();
  // Connecting plans a reading at once.
  expect((await db.select().from(runPlan).where(eq(runPlan.siteId, id)))[0].startsAt.getTime()).toBeLessThan(Date.now() + 1000);
  await db.delete(runPlan).where(eq(runPlan.siteId, id));
  const done = await read(id);
  expect(done.status).toBe("done");
  expect(await searchCounts(id)).toEqual({ "all:total": 40, "all:page": 80, "all:query": 120, "all:page_query": 120, "all:country": 40, "all:device": 40, "ai:total": 40, "ai:page": 80, "ai:country": 40, "ai:device": 40 });
  expect(await source(id, "gsc")).toMatchObject({ dataUntil: UNTIL, sync: { history: true, sitemaps: [{ path: "https://example.com/sitemap.xml", warnings: 1 }] } });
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
  expect(await pagesOutOfIndex(id)).toBe(1);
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
