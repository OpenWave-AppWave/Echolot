import { generateKeyPairSync, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { indexState, isAlert } from "@/platform/db/inspections";
import { analyticsRow, connectionTest, googleSource, searchRow, site as siteTable, siteSource } from "@/platform/db/schema";
import { startFakeGoogle } from "@/test/google/server";
import { newMember, newSite } from "@/test/sites";
import { addDays, dayIn } from "@/lib/days";
import { isPriceQuery } from "@/lib/phrases";
import { enquiryMonths, monthsToType, saveEnquiries } from "./enquiries";
import { analyticsTraffic, enquiriesIn, isBrandQuery, searchTraffic, sourceOf } from "./traffic";
import { checkVisits, lastTest, skipVisitTest, startVisitTest } from "./visit-test";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const KEY = JSON.stringify({ type: "service_account", client_email: "echolot@example.iam.gserviceaccount.com", private_key: privateKey });
const UNTIL = "2026-12-20";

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

/** A site with both sources connected and read as far as `UNTIL`, its rows written by the test. */
async function site({ keyEvents = ["generate_lead"] }: { keyEvents?: string[] } = {}) {
  const host = `traffic-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { brand: "Serwis Kowalski" });
  const by = await newMember();
  for (const kind of ["gsc", "ga4"] as const) {
    const property = kind === "gsc" ? "sc-domain:kowalski.example" : "properties/111";
    await db.insert(siteSource).values({ siteId: id, kind, state: "connected" });
    await db.insert(googleSource).values({ siteId: id, kind, property, dataProperty: property, timeZone: "Europe/Warsaw", dataUntil: UNTIL, confirmedAt: new Date("2026-12-01T11:30:00Z"), confirmedBy: by, sync: { history: true, keyEvents } });
  }
  return { id, by, host };
}
const search = (siteId: string, day: string, values: Partial<typeof searchRow.$inferInsert> = {}) => db.insert(searchRow).values({ siteId, day, scope: "all", grain: "total", keys: [], clicks: 2, impressions: 100, ...values });
const sessions = (siteId: string, day: string, values: Partial<typeof analyticsRow.$inferInsert> = {}) => db.insert(analyticsRow).values({ siteId, day, report: "all", sessions: 10, ...values });

it("a figure without data is no data, never a zero, and nothing is compared with days that are not stored", async () => {
  const { id } = await site();
  expect(await searchTraffic(id)).toMatchObject({ impressions: { now: null, before: null }, clicks: { now: null, before: null }, ai: { now: null }, price: { impressions: { now: null } }, days: [] });
  expect(await analyticsTraffic(id)).toMatchObject({ ai: { now: null, before: null }, sessions: { now: null }, enquiries: { now: null }, days: [] });
  // Stored from the first day of the window: the days before it are not compared with.
  await search(id, "2026-11-23");
  const found = (await searchTraffic(id))!;
  expect(found).toMatchObject({ from: "2026-11-23", to: UNTIL, prevFrom: "2026-10-26", prevTo: "2026-11-22", collected: null });
  expect(found.impressions).toEqual({ now: 100, before: null });
  expect(found.days).toEqual([{ day: "2026-11-23", value: 100 }]);
});

it("a figure of 28 days is not given before there are 28 days: how many there are is said instead", async () => {
  const { id } = await site();
  await search(id, "2026-12-11");
  await sessions(id, "2026-12-11");
  expect(await searchTraffic(id)).toMatchObject({ collected: 10, impressions: { now: null, before: null }, clicks: { now: null }, ai: { now: null }, price: { impressions: { now: null } } });
  expect(await analyticsTraffic(id)).toMatchObject({ collected: 10, sessions: { now: null, before: null }, ai: { now: null }, direct: { now: null }, enquiries: { now: null } });
  // Data that ends before the window began: none of its days.
  expect(await searchTraffic(id, "2026-12-01")).toMatchObject({ collected: 0, impressions: { now: null } });
});

it("a firm without a name of three letters has no figure of its name", async () => {
  const { id } = await site();
  await db.update(siteTable).set({ brand: "AB" }).where(eq(siteTable.id, id));
  await search(id, "2026-11-23");
  expect((await searchTraffic(id))!.brand).toBeNull();
});

it("nothing stored of another property is shown under the newly chosen one, before the worker starts over", async () => {
  const { id } = await site();
  await search(id, "2026-11-23");
  await sessions(id, "2026-11-23");
  await db.update(googleSource).set({ property: "properties/222" }).where(eq(googleSource.siteId, id));
  expect(await searchTraffic(id)).toBeNull();
  expect(await analyticsTraffic(id)).toBeNull();
  expect(await sourceOf(id, "gsc")).toMatchObject({ until: null, sync: {} });
});

it("[F8.5] only a verdict that says so is out of the index, and only a recent one raises the alert", () => {
  expect(["PASS", "FAIL", "NEUTRAL", "VERDICT_UNSPECIFIED", "PARTIAL", "something", null].map(indexState)).toEqual(["in", "out", "out", "unknown", "unknown", "unknown", "unknown"]);
  const now = new Date("2026-12-28T11:30:00Z");
  expect(isAlert({ verdict: "FAIL", day: "2026-12-27" }, now)).toBe(true);
  expect(isAlert({ verdict: "FAIL", day: "2026-12-01" }, now)).toBe(false);
  expect(isAlert({ verdict: "VERDICT_UNSPECIFIED", day: "2026-12-27" }, now)).toBe(false);
});

it("[F9.5] AI impressions are a part of the total; without AI rows there were none; price and brand queries are summed", async () => {
  const { id } = await site();
  await search(id, "2026-10-26", { impressions: 60 });
  await search(id, UNTIL, { impressions: 100 });
  expect((await searchTraffic(id))!.ai).toEqual({ now: 0, before: 0 });
  await search(id, UNTIL, { scope: "ai", impressions: 8, clicks: 1 });
  await search(id, UNTIL, { grain: "query", keys: ["naprawa ekspresu cena"], impressions: 30 });
  await search(id, UNTIL, { grain: "query", keys: ["serwis kowalski <img src=x onerror=alert(1)>"], impressions: 5 });
  await search(id, UNTIL, { grain: "query", keys: ["ceneo ekspres"], impressions: 7 });
  const found = (await searchTraffic(id))!;
  expect(found.impressions).toEqual({ now: 100, before: 60 });
  expect(found.ai).toEqual({ now: 8, before: 0 });
  expect(found.price.impressions.now).toBe(30);
  expect(found.brand!.impressions.now).toBe(5);
  expect(found.queries.map(({ key }) => key)).toEqual(["naprawa ekspresu cena", "ceneo ekspres", "serwis kowalski <img src=x onerror=alert(1)>"]);
  for (const query of ["cennik", "ile kosztuje naprawa", "koszt", "price list", "how much"]) expect(isPriceQuery(query), query).toBe(true);
  for (const query of ["centrum serwisowe", "ceneo", "recenzje"]) expect(isPriceQuery(query), query).toBe(false);
  expect(isBrandQuery("SERWIS  Kowalski łódź", ["Serwis Kowalski"])).toBe(true);
  expect(isBrandQuery("serwis", [""])).toBe(false);
});

it("[F9.4][X.6] sessions from AI stand beside all sessions, and the test visit is in neither", async () => {
  const { id } = await site();
  await sessions(id, "2026-11-23", { sessions: 0 });
  await sessions(id, UNTIL, { sessions: 20 });
  await sessions(id, UNTIL, { report: "ai", source: "chatgpt.com", page: "/cennik", sessions: 3 });
  await sessions(id, UNTIL, { report: "key_event", source: "google", medium: "organic", event: "generate_lead", keyEvents: 2 });
  await sessions(id, UNTIL, { report: "key_event", source: "newsletter", medium: "email", event: "generate_lead", keyEvents: 5 });
  expect(await analyticsTraffic(id)).toMatchObject({ sessions: { now: 20 }, ai: { now: 3 }, direct: { now: 0 }, enquiries: { now: 2 }, removed: 0 });
  await db.insert(connectionTest).values({ siteId: id, status: "arrived", startedAt: new Date("2026-12-20T11:30:00Z"), arrivedAt: new Date("2026-12-20T13:30:00Z"), day: UNTIL, source: "chatgpt.com", page: "/cennik" });
  expect(await analyticsTraffic(id)).toMatchObject({ sessions: { now: 19 }, ai: { now: 2 }, days: [{ day: "2026-11-23", value: 0 }, { day: UNTIL, value: 2 }], sources: [{ key: "chatgpt.com", now: 2 }], pages: [{ key: "/cennik", now: 2 }], removed: 1 });
});

it("[F7.8] without a key event in the property enquiries are no data, not none", async () => {
  const { id } = await site({ keyEvents: [] });
  await sessions(id, "2026-11-23");
  expect((await analyticsTraffic(id))!.enquiries).toEqual({ now: null, before: null });
});

it("[X.8] the two figures of a month stand side by side; a month not covered has no data and nothing is added up", async () => {
  const { id, by } = await site();
  const now = new Date("2026-12-28T11:30:00Z");
  expect((await monthsToType(id, now))[0]).toBe("2026-11-01");
  expect(await saveEnquiries(id, "2026-11-01", 4, by)).toBe(true);
  expect(await saveEnquiries(id, "2030-01-01", 4, by)).toBe(false);
  expect(await saveEnquiries(id, "2026-11-01", -1, by)).toBe(false);
  expect(await enquiryMonths(id)).toEqual([{ month: "2026-11-01", named: 4, counted: null }]);
  await sessions(id, "2026-10-31");
  await sessions(id, "2026-11-05", { report: "key_event", source: "perplexity.ai", medium: "referral", event: "generate_lead", keyEvents: 3 });
  expect(await enquiriesIn(id, "2026-11-01")).toBe(3);
  expect(await enquiryMonths(id)).toEqual([{ month: "2026-11-01", named: 4, counted: 3 }]);
  await saveEnquiries(id, "2026-11-01", null, by);
  expect(await enquiryMonths(id)).toEqual([]);
});

it("[X.6] a test visit is looked for until it arrives, or for 48 hours, and can be skipped", async () => {
  const { id, by, host } = await site();
  fake.control({ service: { sites: [], properties: [{ id: "111", name: "Serwis", uri: `https://${host}` }] } });
  expect(await startVisitTest(id, by)).toBe(true);
  const started = (await lastTest(id))!.startedAt;
  await checkVisits(id);
  expect(await lastTest(id)).toMatchObject({ status: "pending" });
  await checkVisits(id, new Date(started.getTime() + 49 * 3_600_000));
  expect(await lastTest(id)).toMatchObject({ status: "missing", day: null });

  await startVisitTest(id, by);
  const today = dayIn(new Date(), "Europe/Warsaw");
  // A visit from before the test is not the test's.
  fake.control({ visit: { day: addDays(today, -1), time: "1000" } });
  await checkVisits(id);
  expect(await lastTest(id)).toMatchObject({ status: "pending" });
  // A visit from another assistant is somebody else's: the test is made in ChatGPT.
  fake.control({ visit: { day: today, time: "2359", source: "perplexity.ai" } });
  await checkVisits(id);
  expect(await lastTest(id)).toMatchObject({ status: "pending" });
  fake.control({ visit: { day: today, time: "2359" } });
  await checkVisits(id);
  expect(await lastTest(id)).toMatchObject({ status: "arrived", day: today, source: "chatgpt.com", page: "/cennik" });

  await skipVisitTest(id, by);
  expect(await lastTest(id)).toMatchObject({ status: "skipped" });
  expect((await db.select().from(connectionTest).where(eq(connectionTest.siteId, id))).length).toBe(3);

  await db.update(siteSource).set({ state: "needs_attention" }).where(eq(siteSource.siteId, id));
  expect(await startVisitTest(id, by)).toBe(false);
});

it("[M.2] more queries than are listed are summed into one row, and a day after the data is no window", async () => {
  const { id } = await site();
  await search(id, "2026-10-26");
  await search(id, UNTIL, { impressions: 1000 });
  for (let n = 1; n <= 12; n++) await search(id, UNTIL, { grain: "query", keys: [`cena ${n}`], impressions: n });
  const found = (await searchTraffic(id))!;
  expect(found.named.price).toMatchObject({ others: 2, otherValue: 3 });
  expect(found.named.price.rows).toHaveLength(10);
  expect(await searchTraffic(id, "2027-01-30")).toBeNull();
});
