import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { addTopics, asideOf, keepPhrases, readPhrases } from "@/features/questions/server";
import { keywordSteps, planKeywords } from "@/features/search/server";
import { db } from "@/platform/db/client";
import { firm, googleSource, phrase, providerCall, providerError, run, runPlan, runStep, searchRow, site, topic } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";

const data = await startFake();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
beforeEach(async () => {
  data.control({ reset: true });
  for (const table of [providerError, site]) await db.delete(table);
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString().slice(0, 10);
const STEPS = keywordSteps({ readPhrases, keepPhrases, addTopics, asideOf });
async function newFirm(values: Partial<typeof site.$inferInsert> = {}, host = "kowalski.example") {
  const { id } = await newSite(host, { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: await newMember(), businessType: "local_service", city: "Kraków", locationCode: 1011367, services: ["Naprawa ekspresów"], ...values });
  return id;
}
/** One list, to its end. */
async function lists(siteId: string, parameters: Record<string, unknown> = {}) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "keywords", parameters }).returning();
  for (let i = 0; i < 4; i++) {
    await executeRun(id, { keywords: STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    await collectOrders();
  }
  const rows = await db.select({ key: runStep.key, status: runStep.status, code: runStep.errorCode }).from(runStep).where(eq(runStep.runId, id)).orderBy(runStep.position);
  return Object.fromEntries(rows.map(({ key, status, code }) => [key, code ?? status]));
}
/** The results of one phrase end early, which proves nothing about the website. */
const DONE = { collect_own: "done", expand_phrases: "done", read_phrase_demand: "done", read_group_results: "incomplete", group_phrases: "done" };
const phrasesOf = async (siteId: string) => new Map((await db.select().from(phrase).where(eq(phrase.siteId, siteId))).map((one) => [one.text, one]));
const callsOf = (siteId: string, endpoint: string) => db.select().from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, endpoint)));
const groupsOf = async (siteId: string) =>
  Object.fromEntries([...Map.groupBy(await db.select().from(phrase).where(and(eq(phrase.siteId, siteId), isNotNull(phrase.groupHead))).orderBy(phrase.text), ({ groupHead }) => groupHead!)].map(([head, all]) => [head, all.map(({ text }) => text)]));

async function withConsole(siteId: string, queries: [string, number, number][]) {
  await db.insert(googleSource).values({ siteId, kind: "gsc", property: "sc-domain:example.com", dataProperty: "sc-domain:example.com", confirmedAt: new Date(), confirmedBy: await newMember() });
  await db.insert(searchRow).values(queries.map(([query, impressions, position]) => ({ siteId, day: daysAgo(3), scope: "all" as const, grain: "query" as const, keys: [query], clicks: 0, impressions, position })));
}

it("[H.1] five sources fill the list, each phrase with its own; what tells of a person or another firm never leaves", async () => {
  const id = await newFirm();
  await db.insert(firm).values({ siteId: id, name: "Rywal Kawa", host: "rywal.example", reason: "{}" });
  await withConsole(id, [["ekspres nie grzeje", 40, 14], ["naprawa ekspresu jan@example.com", 90, 14], ["ekspres 600700800", 90, 14], ["ekspres ewa@example.com", 90, 14], ["ekspres 22.345.67", 90, 14], ["ekspres przecieka", 3, 14], ["dobry ekspres", 90, 4], ["serwis rywal kawa", 50, 15]]);
  await db.transaction((tx) => addTopics(tx, id, "pl", [{ question: "Ile trwa naprawa ekspresu?", source: "people_also_ask", sourceText: "x" }]));
  // Kept by an earlier look for phrases to follow, before anybody asked what they tell.
  const kept = { siteId: id, country: "PL", language: "pl", origin: "search_console" as const };
  await db.insert(phrase).values(["ekspres ewa example.com", "ekspres 22.345.67", "ekspres przecieka"].map((text) => ({ ...kept, text })));
  expect(await lists(id)).toEqual(DONE);
  const found = await phrasesOf(id);
  const origins = Object.fromEntries([...found].map(([text, { origin }]) => [text, origin]));
  expect(origins).toMatchObject({ "ekspres nie grzeje": "search_console", "ile trwa naprawa ekspresu": "asked", "odkamienianie ekspresu": "idea", "naprawa ekspresu ciśnieniowego": "idea", "jak wyczyścić ekspres do kawy": "related", "serwis ekspresów cennik": "gap" });
  expect(found.get("ile trwa naprawa ekspresu")!.topicId).not.toBeNull();
  expect([...found.keys()].filter((text) => /jan|600700800|dobry|rywal/.test(text))).toEqual([]);
  const sent = JSON.stringify(data.tasks.map((one) => one.data));
  expect(sent).not.toMatch(/jan|ewa|345|600700800|przecieka|serwis rywal kawa/);
  // The audit asks the very same of a competitor, so one answer serves both.
  expect((await callsOf(id, "phrase_gap"))[0].parameters).toEqual({ target1: "rywal.example", target2: "kowalski.example", location_code: 2616, language_code: "pl", intersections: false, item_types: ["organic"], limit: 100 });
});

it("[H.1] without a competitor and Search Console the rest makes the list; a name only heard of is left out", async () => {
  const id = await newFirm();
  data.control({ of: "keyword_suggestions", result: { items: [{ keyword: "naprawa Kawomax Express", keyword_info: null }, { keyword: "naprawa ekspresów szybko", keyword_info: null }].map((one) => ({ ...one, keyword: one.keyword.toLowerCase() })), items_count: 2 } });
  await db.insert(firm).values({ siteId: id, name: "Kawomax Express", listingId: "1", reason: "{}", until: new Date() });
  expect(await lists(id)).toEqual(DONE);
  const found = await phrasesOf(id);
  expect(found.has("naprawa ekspresów szybko")).toBe(true);
  expect(found.has("naprawa kawomax express")).toBe(false);
});

it("[H.2] groups by meaning, keeps the place of the website and says no data where there is none; the same again costs nothing", async () => {
  const id = await newFirm();
  expect(await lists(id)).toEqual(DONE);
  const groups = await groupsOf(id);
  expect(groups["naprawa ekspresu ciśnieniowego"]).toEqual(["naprawa ekspresu ciśnieniowego", "serwis ekspresów ciśnieniowych"]);
  expect(groups["jak wyczyścić ekspres do kawy"]).toEqual(["jak często odkamieniać ekspres", "jak wyczyścić ekspres do kawy", "odkamienianie ekspresu", "odkamienianie ekspresu octem"]);
  const found = await phrasesOf(id);
  expect(found.get("naprawa ekspresu do kawy cennik")).toMatchObject({ ownRank: 2, ownUrl: "https://kowalski.example/" });
  expect(found.get("serwis ekspresów do kawy")).toMatchObject({ resultsCallId: null, ownRank: null });
  // Read whole, and the website is in none of the places.
  expect(found.get("odkamienianie ekspresu")).toMatchObject({ ownRank: null, ownUrl: null });
  expect(found.get("odkamienianie ekspresu")!.resultsCallId).not.toBeNull();
  // Asked for, and the provider knows nothing: that is told from never asked.
  expect(found.get("naprawa ekspresu do kawy w domu klienta")).toMatchObject({ months: [] });
  expect(found.get("naprawa ekspresu do kawy w domu klienta")!.readAt).not.toBeNull();
  expect((await db.select().from(topic).where(and(eq(topic.siteId, id), eq(topic.source, "people_also_ask")))).length).toBeGreaterThan(0);
  // What people also ask, found in the results, joins the next list.
  expect(await lists(id)).toEqual(DONE);
  const next = await groupsOf(id);
  expect(Object.values(next).flat()).toEqual(expect.arrayContaining([...Object.values(groups).flat(), "ile kosztuje naprawa ekspresu"]));
  const paid = data.sent.length;
  expect(await lists(id)).toEqual(DONE);
  expect(await groupsOf(id)).toEqual(next);
  expect(data.sent.length).toBe(paid);
});

it("[H.1] a typed topic asks and reads only its own phrases, and does not move the date of the list", async () => {
  const id = await newFirm({ measureSince: new Date() });
  await db.insert(phrase).values({ siteId: id, text: "ekspres do biura", country: "PL", language: "pl", origin: "idea" });
  expect(await lists(id, { topic: "odkamienianie" })).toEqual(DONE);
  const [asked] = await callsOf(id, "phrase_overview");
  expect((asked?.parameters as { keywords: string[] } | undefined)?.keywords).not.toContain("ekspres do biura");
  const [{ parameters }] = await db.select({ parameters: run.parameters }).from(run).where(eq(run.siteId, id));
  expect((parameters.chosen as string[])[0]).toBe("odkamienianie");
  expect((parameters.chosen as string[]).length).toBeLessThanOrEqual(20);
  expect((await callsOf(id, "phrase_gap")).length).toBe(0);
  await planKeywords();
  expect(await db.select().from(runPlan).where(eq(runPlan.siteId, id))).toEqual([]);
});

it("the first list waits for a person; the next one comes after thirty days, only while the app measures by itself", async () => {
  const [on, off, paused] = await Promise.all([newFirm({ measureSince: new Date() }), newFirm({}, "a.example"), newFirm({ measureSince: new Date(), autoPausedAt: new Date() }, "b.example")]);
  await planKeywords();
  expect(await db.select().from(runPlan)).toEqual([]);
  for (const siteId of [on, off, paused]) await db.insert(run).values({ siteId, kind: "keywords", status: "done", finishedAt: new Date() });
  await planKeywords();
  const plans = await db.select().from(runPlan);
  expect(plans.map(({ siteId }) => siteId)).toEqual([on]);
  expect(Math.round((plans[0].startsAt.getTime() - Date.now()) / DAY)).toBeGreaterThanOrEqual(29);
});
