import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { groupNow, moveGroup } from "@/features/search/server";
import { db } from "@/platform/db/client";
import { googleSource, page, phrase, providerCall, run, runStep, searchRow, site, task, topic } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { chooseGroup } from "./choose";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const year = (volume: number) => Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, volume }));
type Given = { text: string; head?: string; volume?: number | null; /** Undefined: not read. Null: read, and we are nowhere. */ rank?: number | null; url?: string; location?: number; daysAgo?: number; intent?: string };

/** A firm whose list was made: phrases in groups, each with what Google answered. */
async function listed(given: Given[]) {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", locationCode: 2616, services: ["Naprawa"] });
  await db.insert(page).values({ siteId, address: "/oferta", kind: "offer" });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "keywords", status: "done", finishedAt: new Date() }).returning();
  const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 1, key: "read_group_results", total: 1 }).returning();
  for (const { text, head = given[0].text, volume = 100, rank, url = "https://example.com/oferta", location = 2616, daysAgo = 1, intent } of given) {
    const at = new Date(Date.now() - daysAgo * 86_400_000);
    const call = rank === undefined ? null : (await db.insert(providerCall).values({ siteId, runStepId, unit: text, endpoint: "google_results", mode: "queue", shared: false, state: "done", parameters: { keyword: text }, askedLocation: location, askedLanguage: "pl", settledAt: at, readAt: at }).returning())[0];
    await db.insert(phrase).values({ siteId, text, country: "PL", language: "pl", origin: "idea", groupHead: head, intent, readAt: at, months: volume === null ? [] : year(volume), resultsCallId: call?.id, ownRank: rank ?? null, ownUrl: rank ? url : null });
  }
  return { siteId, by };
}
const now = async (siteId: string, head: string) => (await groupNow(siteId, head))!;
const tasksOf = (siteId: string) => db.select().from(task).where(eq(task.siteId, siteId));

it("[H.4] demand is the largest of the group and never a sum; what nobody knows is no data and not zero", async () => {
  const { siteId } = await listed([{ text: "naprawa ekspresu", volume: 300, rank: 14 }, { text: "serwis ekspresu", volume: 200, rank: null }, { text: "ekspres nie działa", head: "ekspres nie działa", volume: null }]);
  const group = await now(siteId, "naprawa ekspresu");
  expect(group).toMatchObject({ median: 300, state: "open", read: 2, decision: { kind: "improve", url: "https://example.com/oferta" }, best: { text: "naprawa ekspresu" } });
  expect(await now(siteId, "ekspres nie działa")).toMatchObject({ median: null, read: 0, decision: { kind: "unknown" } });
});

it("[H.3] results of another city, or older than a month, count as not read", async () => {
  const { siteId } = await listed([{ text: "naprawa ekspresu", rank: 14, location: 1011367 }, { text: "serwis ekspresu", rank: 14, daysAgo: 45 }]);
  expect(await now(siteId, "naprawa ekspresu")).toMatchObject({ read: 0, best: null, decision: { kind: "unknown" }, phrases: [{ callId: null, readAt: null }, { callId: null, readAt: null }] });
});

it("[H.4] a firm of the whole country sees its list while nobody can reach the provider; results of a city are not its own", async () => {
  const { siteId } = await listed([{ text: "naprawa ekspresu", rank: 14 }, { text: "serwis ekspresu", rank: 3, location: 1011367 }]);
  await db.update(site).set({ locationCode: null }).where(eq(site.id, siteId));
  expect(await now(siteId, "naprawa ekspresu")).toMatchObject({ read: 1, best: { text: "naprawa ekspresu" } });
});

/** What Search Console holds: the words as they were typed, the page and how often. */
async function shown(siteId: string, by: string, ...rows: [string, string, number][]) {
  await db.insert(googleSource).values({ siteId, kind: "gsc", property: "sc-domain:example.com", dataProperty: "sc-domain:example.com", confirmedAt: new Date(), confirmedBy: by });
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const row = { siteId, day, scope: "all" as const, clicks: 0, position: 35 };
  await db.insert(searchRow).values(rows.flatMap(([query, url, impressions]) => [{ ...row, grain: "query" as const, keys: [query], impressions }, { ...row, grain: "page_query" as const, keys: [url, query], impressions }]));
}

it("[H.3] a page that Search Console knows for other forms of the phrase is improved, and the task names that source", async () => {
  const { siteId, by } = await listed([{ text: "naprawa ekspresu cena", rank: null }, { text: "serwis ekspresu", rank: null }]);
  await shown(siteId, by, ["Naprawa ekspresu, cena?", "https://example.com/oferta", 7], ["naprawa ekspresu cena", "https://example.com/oferta", 5]);
  expect(await now(siteId, "naprawa ekspresu cena")).toMatchObject({ decision: { kind: "improve", url: "https://example.com/oferta" }, source: { tool: "search_console" }, phrases: [{ impressions: 12 }, {}] });
  await chooseGroup(siteId, by, "naprawa ekspresu cena");
  expect(await tasksOf(siteId)).toMatchObject([{ reasons: [{ tool: "search_console", rawResponseId: null }] }]);
});

it("[H.3] a few impressions are too little to improve a page, and enough not to say that there is none", async () => {
  const { siteId, by } = await listed([{ text: "naprawa ekspresu", rank: null }, { text: "serwis ekspresu", rank: null }]);
  expect(await now(siteId, "naprawa ekspresu")).toMatchObject({ decision: { kind: "offer_page" }, source: { tool: "google_results" } });
  await shown(siteId, by, ["naprawa ekspresu", "https://example.com/oferta", 3]);
  expect(await now(siteId, "naprawa ekspresu")).toMatchObject({ decision: { kind: "unknown", url: null } });
});

it("[H.3] a page of our own becomes one task of that page, and the group stands as chosen", async () => {
  const { siteId, by } = await listed([{ text: "naprawa ekspresu", rank: 14 }, { text: "serwis ekspresu", rank: 8 }]);
  const chosen = await chooseGroup(siteId, by, "naprawa ekspresu");
  expect(await chooseGroup(siteId, by, "naprawa ekspresu")).toEqual(chosen);
  expect(await tasksOf(siteId)).toMatchObject([{ matter: "page_for_phrases", place: "/oferta", reasons: [{ code: "phrase_group_improve", details: { phrases: ["naprawa ekspresu", "serwis ekspresu"], demand: 100 } }] }]);
  expect(await now(siteId, "naprawa ekspresu")).toMatchObject({ state: "tasked", taskId: (chosen as { taskId: string }).taskId });
});

it("[H.3] a need without a page opens a question of customers with all its phrases, and the task is about it", async () => {
  const { siteId, by } = await listed([{ text: "jak odkamienić ekspres", rank: null, intent: "informational" }, { text: "odkamienianie ekspresu", rank: null }]);
  expect(await chooseGroup(siteId, by, "jak odkamienić ekspres")).toMatchObject({ ok: true });
  const [own] = await db.select().from(topic).where(eq(topic.siteId, siteId));
  expect(own).toMatchObject({ question: "jak odkamienić ekspres", scope: "kept", source: "team", addedBy: by });
  expect((await db.select().from(phrase).where(eq(phrase.siteId, siteId))).map(({ topicId }) => topicId)).toEqual([own.id, own.id]);
  expect(await tasksOf(siteId)).toMatchObject([{ matter: "answer_question", place: own.id, topicId: own.id, reasons: [{ code: "phrase_group_article" }] }]);
  const { siteId: other } = { siteId: (await newSite("inna.example")).id };
  expect(await moveGroup(other, "jak odkamienić ekspres", own.id)).toEqual({ ok: false, error: "topic_gone" });
  expect(await chooseGroup(other, by, "jak odkamienić ekspres")).toEqual({ ok: false, error: "group_gone" });
});

it("[H.3] a skipped group takes no task and stays skipped while its main phrase does", async () => {
  const { siteId, by } = await listed([{ text: "naprawa ekspresu", rank: null }, { text: "serwis ekspresu", rank: null }]);
  const skip = { skipReason: "not_ours" as const, skippedBy: by, skippedAt: new Date() };
  await db.update(phrase).set(skip).where(and(eq(phrase.siteId, siteId), eq(phrase.text, "naprawa ekspresu")));
  expect(await now(siteId, "naprawa ekspresu")).toMatchObject({ state: "skipped", skipped: { reason: "not_ours" } });
  expect(await chooseGroup(siteId, by, "naprawa ekspresu")).toEqual({ ok: false, error: "group_gone" });
});
