import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { finding, followedPhrase, googleSource, page, phrase, positionReading, providerCall, providerError, run, searchRow, site, siteChange, topic } from "@/platform/db/schema";
import { askNow, collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { resultsOf } from "./results";
import { POSITION_STEPS } from "./steps";
import { attach, topicsOf } from "./topics";
import { beforeOf, clicksOf, phrasesMoved, placesByTopic, positionsOf } from "./view";

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  data.control({ reset: true });
  for (const table of [providerError, site]) await db.delete(table);
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});

const KRAKOW = 1011367;
let member: string;
let zone: string;
const newFirm = async () => {
  member = await newMember();
  const firm = await newSite("kowalski.example", { confirmedAt: new Date(), confirmedBy: member, city: "Kraków", locationCode: KRAKOW });
  zone = firm.timeZone;
  return firm.id;
};
/** The day of the site so many days ago, and noon of it. */
const ago = (days: number) => addDays(dayIn(new Date(), zone), -days);
const noon = (days: number) => localInstant(ago(days), "12:00", zone);
type Cell = number | null | "gap" | { rank: number; url: string; otherUrls?: string[] };
type Given = Partial<typeof followedPhrase.$inferInsert> & { coreKeyword?: string; topicId?: string; phraseId?: string };
/** A followed phrase with its readings: the last cell is of `until` days ago. */
async function follows(siteId: string, text: string, cells: Cell[] = [], { coreKeyword, topicId, phraseId, ...given }: Given = {}, until = 0) {
  const id = phraseId ?? (await db.insert(phrase).values({ siteId, text, country: "PL", language: "pl", origin: "idea", coreKeyword, topicId }).returning())[0].id;
  const [row] = await db.insert(followedPhrase).values({ phraseId: id, siteId, purpose: "offer", city: "Kraków", locationCode: KRAKOW, core: true, onMaps: false, addedBy: member, addedAt: noon(300), ...given }).returning();
  const readings = cells.map((cell, i) => {
    const about = { followedId: row.id, siteId, surface: "google" as const, day: ago(until + cells.length - 1 - i) };
    if (cell === "gap") return { ...about, problem: "partial" };
    const { rank, url, otherUrls } = cell === null ? { rank: null, url: null, otherUrls: [] } : typeof cell === "number" ? { rank: cell, url: "https://kowalski.example/", otherUrls: [] } : { otherUrls: [], ...cell };
    return { ...about, rank, url, otherUrls, depth: 20 };
  });
  if (readings.length) await db.insert(positionReading).values(readings);
  return row;
}
const changes = async (siteId: string, days: number, field: "title" | "date" | "sitemap" = "title") => {
  const [found] = field === "sitemap" ? [] : await db.insert(page).values({ siteId, address: `/${field}`, studied: true }).returning();
  await db.insert(siteChange).values({ siteId, pageId: found?.id, at: noon(days), field, before: "a", after: "b", planned: false });
};
const same = (cell: Cell, times: number): Cell[] => Array.from({ length: times }, () => cell);
const zeroAt = (siteId: string, days: number) => db.insert(run).values({ siteId, kind: "point_zero", status: "done", createdAt: noon(days) });
const newTopic = async (siteId: string, question: string) => (await db.insert(topic).values({ siteId, question, key: question, subject: "other", source: "phrase", sourceText: question, scope: "service" }).returning())[0].id;
const byText = async (siteId: string) => new Map((await positionsOf(siteId))!.phrases.map((one) => [one.text, one]));

const RUN = { tries: 2, firstPauseMs: 1 };
async function readToday(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "positions" }).returning();
  for (let i = 0; i < 4; i++) {
    await executeRun(id, { positions: POSITION_STEPS }, new AbortController().signal, RUN);
    await collectOrders();
  }
  expect((await db.select().from(run).where(eq(run.id, id)))[0]).toMatchObject({ status: "done" });
  return id;
}
const result = (host: string, rank: number, path = "/") => ({ type: "organic", rank_group: rank, rank_absolute: rank, domain: host, url: `https://${host}${path}`, title: "Wynik" });
/** Twenty places; `ours`: which pages of the firm stand where. `others`: whose websites the rest are. */
const showing = (ours: Record<number, string> = {}, others = "inny", more: object[] = []) => {
  const items = [...Array.from({ length: 20 }, (_, i) => (ours[i + 1] ? result("kowalski.example", i + 1, ours[i + 1]) : result(`${others}-${i}.example`, i + 1))), ...more];
  return { result: { items, items_count: items.length, item_types: [...new Set(items.map((one) => (one as { type: string }).type))] } };
};

describe("[G.3] what the screens say of the stored days", () => {
  it("counts the list of point zero against the readings before it, and names every phrase it leaves out", async () => {
    const id = await newFirm();
    await zeroAt(id, 14);
    // Seven days before point zero, the day of it, and fourteen since.
    await follows(id, "spadła", [...same(5, 7), ...same(15, 15)]);
    await follows(id, "weszła", [...same(15, 7), ...same(2, 15)]);
    await follows(id, "luki", [...same(5, 3), ...same("gap", 16), 5, 5, 5]);
    await follows(id, "dodana", same(3, 9), { core: false, addedAt: noon(8) });
    const now = (await positionsOf(id))!;
    expect(now.headline).toMatchObject({ hits: 1, of: 2, few: 1, moved: 0, later: 1, before: { hits: 1, first: 0 }, up: 1, down: 1 });
    const at = await byText(id);
    expect(at.get("spadła")).toMatchObject({ value: "11-20", span: { from: ago(6), to: ago(0) }, baseline: { kind: "zero", place: "4-10", days: 7 }, verdict: { state: "changed", side: "down" }, isFixed: true });
    expect(at.get("luki")).toMatchObject({ value: null, span: null, collected: 6, verdict: null, last: { day: ago(0) } });
    // Its own start, not point zero.
    expect(at.get("dodana")).toMatchObject({ value: "1-3", baseline: { kind: "first" }, verdict: { state: "same" }, isFixed: false });
  });

  it("[U.8] days on which nothing was due are left out of the chart; a due one without a row stays as a gap, also in the seven days after a change", async () => {
    // A Monday, so that Monday and Thursday are 0, 4, 7, 11, 14 and 18 days ago.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-21T12:00:00Z") });
    try {
      const id = await newFirm();
      const { id: followedId } = await follows(id, "przegląd");
      const about = { followedId, siteId: id, surface: "google" as const };
      const read = [39, 35, 32, 28, 25, 21, 18, 9, 8, 4, 3, 0].map((days) => ({ ...about, day: ago(days), rank: 5, url: "https://kowalski.example/", depth: 20 }));
      await db.insert(positionReading).values([...read, { ...about, day: ago(14), problem: "partial" }]);
      await changes(id, 10);
      // [Q.5] What brings no daily reading leaves no gap and marks nothing.
      await changes(id, 17, "date");
      await changes(id, 17, "sitemap");
      expect((await positionsOf(id))!.changeDays).toEqual([ago(10)]);
      const course = (await positionsOf(id))!.course.map(({ day, isRead }) => [day, isRead]);
      const [readOn, gaps] = [[18, 9, 8, 4, 3, 0], [14, 11, 7, 6, 5]];
      expect(course).toEqual([...readOn, ...gaps].sort((a, b) => b - a).map((days) => [ago(days), readOn.includes(days)]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("two moments are compared as they were then, whatever came later", async () => {
    const id = await newFirm();
    const between = (from: number, to: number) => phrasesMoved(id, { from: noon(from), to: noon(to) });
    // In the first ten from 30 to 11 days ago, never before and not since.
    await follows(id, "weszła i spadła", [...same(15, 20), ...same(5, 20), ...same(15, 11)]);
    expect(await between(32, 15)).toBeNull();
    await zeroAt(id, 40);
    expect(await between(32, 15)).toEqual({ then: { hits: 0, of: 1 }, now: { hits: 1, of: 1 }, noise: null, side: "better" });
    expect(await between(15, 0)).toMatchObject({ then: { hits: 1 }, now: { hits: 0 }, side: "worse" });
    expect(await between(40, 15)).toMatchObject({ then: { hits: 0 }, now: { hits: 1 }, side: "better" });
    // Nothing was read so long ago.
    expect(await between(48, 15)).toBeNull();
    expect(await phrasesMoved(id)).toMatchObject({ then: { hits: 0 }, now: { hits: 0 }, side: "same" });
  });

  it("before point zero there is a count and nothing to compare it with", async () => {
    const id = await newFirm();
    await follows(id, "przegląd", same(5, 7));
    const now = (await positionsOf(id))!;
    expect(now.headline).toMatchObject({ hits: 1, of: 1, before: null });
    expect(now.phrases[0]).toMatchObject({ value: "4-10", baseline: null, verdict: null });
  });

  it("[E.3] a site that started after point zero collects its first seven readings, which a change of the website ends", async () => {
    const id = await newFirm();
    await zeroAt(id, 20);
    await follows(id, "przegląd", [5, 5, 5], { addedAt: noon(2) });
    expect((await positionsOf(id))!.headline).toMatchObject({ of: 0, few: 1, collected: 3, moved: 0 });
    await changes(id, 0);
    // Two days before the change are no reference: the collecting starts again after it.
    expect((await positionsOf(id))!.phrases[0].baseline).toBeNull();
    await follows(id, "naprawa", [5, 5, 5, 5], { addedAt: noon(3) });
    expect((await positionsOf(id))!.phrases.find(({ text }) => text === "naprawa")!.baseline).toMatchObject({ kind: "first", place: "4-10", days: 3, to: ago(1) });
  });

  it("a city changed after point zero gives a phrase its own start and takes it out of the headline; the report keeps it", async () => {
    const id = await newFirm();
    await zeroAt(id, 10);
    const old = await follows(id, "przegląd", same(5, 5), { endedAt: noon(8) }, 11);
    await follows(id, "przegląd", same(15, 8), { phraseId: old.phraseId, city: "Warszawa", locationCode: 1011615, addedAt: noon(7) });
    await follows(id, "druga", same(15, 18));
    const now = (await positionsOf(id))!;
    expect(now.headline).toMatchObject({ hits: 0, of: 1, moved: 1, before: { hits: 0 } });
    expect((await byText(id)).get("przegląd")).toMatchObject({ isMoved: true, baseline: { kind: "first", place: "11-20" } });
    const report = (await beforeOf(id, noon(10)))!;
    expect(report).toMatchObject({ known: 2, all: 2, first: 0 });
    expect(report.ranges.get("4-10")).toMatchObject([{ days: 5 }]);
    expect(report.ranges.get("11-20")).toMatchObject([{ days: 7 }]);
  });

  it("the report has no table of a site that follows nothing, and says how far a late start is", async () => {
    const id = await newFirm();
    expect(await beforeOf(id, noon(0))).toBeNull();
    await zeroAt(id, 3);
    await follows(id, "przegląd", [5, 5, 5], { addedAt: noon(2) });
    expect(await beforeOf(id, noon(3))).toMatchObject({ known: 0, all: 1, collected: 3 });
  });

  it("an offer that left the first ten for seven values is an alert, an advice is not", async () => {
    const id = await newFirm();
    const cells = [...same(5, 13), ...same(15, 10)];
    await follows(id, "oferta", cells);
    await follows(id, "porada", cells, { purpose: "advice" });
    const at = await byText(id);
    expect([at.get("oferta")!.leftOn, at.get("porada")!.leftOn]).toEqual([ago(6), null]);
  });
});

describe("[G.4] what stands on the page of a phrase", () => {
  it("who is above, the results with the map, and an AI Overview only as somebody saw it", async () => {
    const id = await newFirm();
    const row = await follows(id, "przegląd");
    data.control(showing({ 3: "/oferta" }, "inny", [{ type: "local_pack", rank_group: 1, rank_absolute: 1, title: "Inna firma", domain: "inna.example", url: "https://inna.example/" }]));
    await readToday(id);
    const now = async () => resultsOf(id, (await byText(id)).get("przegląd")!);
    // The daily reading does not wait for the overview: that it is not there says nothing.
    expect(await now()).toMatchObject({ above: [{ rank: 1, url: "https://inny-0.example/" }, { rank: 2 }], pack: "others", overview: null });
    // The audit asked for it, for the same phrase, place, language and device.
    data.control(showing({ 3: "/oferta" }));
    const audit = (load: boolean, location = KRAKOW) => askNow({ endpoint: "google_results", params: { keyword: "przegląd", location_code: location, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: load }, rhythm: "monthly" }, { siteId: id });
    await audit(true, 2616);
    expect((await now())!.overview).toBeNull();
    await audit(true);
    expect((await now())!.overview).toMatchObject({ isShown: false, by: "audit" });
    expect(await resultsOf((await newSite("example.pl")).id, { id: row.id, last: null })).toBeNull();
  });

  it("two pages that take turns are one finding with its proof, which goes when they stop", async () => {
    const id = await newFirm();
    const at = (path: string) => ({ rank: 4, url: `https://kowalski.example${path}` });
    const topicId = await newTopic(id, "Ile kosztuje przegląd?");
    const row = await follows(id, "przegląd", [at("/oferta"), at("/blog")], { topicId }, 1);
    await follows(id, "druga", same(at("/oferta"), 5), {}, 1);
    const [offer] = await db.insert(page).values({ siteId: id, address: "/oferta" }).returning();
    data.control(showing({ 4: "/oferta" }));
    const runId = await readToday(id);
    const [found, ...more] = await db.select().from(finding);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ siteId: id, runId, stage: 2, strength: "medium", receiver: "input", code: "pages_compete", pageId: offer.id, evidence: "confirmed", tool: "google_results", details: { followedId: row.id, phrase: "przegląd", topicId, how: "returned", days: 3, pages: ["https://kowalski.example/oferta", "https://kowalski.example/blog"] } });
    expect((await byText(id)).get("przegląd")!.rivals).toMatchObject({ how: "returned" });
    await db.update(positionReading).set({ url: "https://kowalski.example/oferta" }).where(eq(positionReading.followedId, row.id));
    await readToday(id);
    expect(await db.$count(finding)).toBe(0);
  });

  it("our other pages in the same results are kept", async () => {
    const id = await newFirm();
    await follows(id, "przegląd");
    data.control(showing({ 4: "/oferta", 7: "/blog", 9: "/oferta?utm_source=x" }));
    await readToday(id);
    expect(await db.select({ url: positionReading.url, others: positionReading.otherUrls }).from(positionReading)).toEqual([{ url: "https://kowalski.example/oferta", others: ["https://kowalski.example/blog"] }]);
  });
});

describe("[D.2] a phrase joins the question it shares a meaning with", () => {
  const topicsNow = async (siteId: string) => new Map((await db.select().from(phrase).where(eq(phrase.siteId, siteId))).map(({ text, topicId }) => [text, topicId]));

  it("by the phrase they are counted with, or by three addresses of the first ten; else it stays without one", async () => {
    const id = await newFirm();
    const [price, repair] = [await newTopic(id, "Ile kosztuje przegląd?"), await newTopic(id, "Kto naprawi ekspres?")];
    await db.insert(phrase).values([{ siteId: id, text: "przegląd cena", country: "PL", language: "pl", origin: "idea", coreKeyword: "przegląd cennik", topicId: price }]);
    await follows(id, "przegląd koszt", [], { coreKeyword: "przegląd cennik" });
    await follows(id, "naprawa ekspresu", [], { topicId: repair });
    await follows(id, "serwis ekspresów");
    await follows(id, "młynek");
    const ask = async (keyword: string, others: string) => {
      data.control(showing({}, others));
      await askNow({ endpoint: "google_results", params: { keyword, location_code: KRAKOW, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: false }, rhythm: "daily" }, { siteId: id });
    };
    for (const text of ["naprawa ekspresu", "serwis ekspresów"]) await ask(text, "ekspres");
    for (const text of ["młynek", "przegląd koszt"]) await ask(text, text === "młynek" ? "mlynek" : "przeglad");
    await readToday(id);
    expect(await topicsNow(id)).toEqual(new Map([["przegląd cena", price], ["przegląd koszt", price], ["naprawa ekspresu", repair], ["serwis ekspresów", repair], ["młynek", null]]));
    // No question was opened for the one that is left.
    expect(await db.$count(topic)).toBe(2);
  });

  it("a person moves it, only to a question of the same site, and the next reading leaves it there", async () => {
    const id = await newFirm();
    const [one, other] = [await newTopic(id, "Pierwsze?"), await newTopic(id, "Drugie?")];
    await db.insert(phrase).values({ siteId: id, text: "przegląd cena", country: "PL", language: "pl", origin: "idea", coreKeyword: "przegląd", topicId: one });
    const row = await follows(id, "przegląd", [], { topicId: one });
    const foreign = await newTopic((await newSite("example.pl")).id, "Obce?");
    expect(await attach(id, row.id, foreign)).toEqual({ ok: false, error: "phrases_changed" });
    // [U.3] A question set aside is offered to nobody and takes no phrase.
    const aside = await newTopic(id, "Trzecie?");
    await db.update(topic).set({ scope: "off_topic" }).where(eq(topic.id, aside));
    expect((await topicsOf(id)).map(({ question }) => question)).toEqual(["Drugie?", "Pierwsze?"]);
    expect(await attach(id, row.id, aside)).toEqual({ ok: false, error: "phrases_changed" });
    expect(await attach(id, crypto.randomUUID(), other)).toEqual({ ok: false, error: "phrases_changed" });
    expect(await attach(id, row.id, other)).toEqual({ ok: true });
    data.control(showing({ 2: "/" }));
    await readToday(id);
    expect((await topicsNow(id)).get("przegląd")).toBe(other);
  });

  it("the question map gets the best range and how many phrases of a question stand in the first ten", async () => {
    const id = await newFirm();
    const [price, repair] = [await newTopic(id, "Ile kosztuje przegląd?"), await newTopic(id, "Kto naprawi ekspres?")];
    await follows(id, "a", same(2, 7), { topicId: price });
    await follows(id, "b", same(12, 7), { topicId: price });
    await follows(id, "c", same(2, 3), { topicId: repair });
    await follows(id, "d", same(2, 7));
    expect(await placesByTopic(id)).toEqual({ newest: ago(0), topics: new Map([[price, { best: "1-3", hits: 1, of: 2, all: 2, collected: 7 }], [repair, { best: null, hits: 0, of: 0, all: 1, collected: 3 }]]) });
  });
});

it("[G.6] clicks and impressions are those of Search Console for the phrase, 28 days, and not of another property", async () => {
  const id = await newFirm();
  const row = (days: number, query: string | null, clicks: number, impressions: number) => ({ siteId: id, day: ago(days), scope: "all" as const, grain: query ? ("query" as const) : ("total" as const), keys: query ? [query] : [], clicks, impressions, position: 1 });
  expect(await clicksOf(id)).toBeNull();
  await db.insert(googleSource).values({ siteId: id, kind: "gsc", dataProperty: "sc-domain:kowalski.example" });
  await db.insert(searchRow).values([row(3, null, 9, 90), row(29, null, 9, 90), row(3, "Przegląd ekspresu", 2, 20), row(5, "przegląd ekspresu", 1, 10), row(31, "przegląd ekspresu", 50, 500)]);
  // From the day 29 days ago there are 27 days.
  expect(await clicksOf(id)).toMatchObject({ isShort: true, sums: new Map() });
  await db.insert(searchRow).values(row(40, null, 1, 1));
  expect(await clicksOf(id)).toEqual({ from: ago(30), to: ago(3), isShort: false, sums: new Map([["przegląd ekspresu", { clicks: 3, impressions: 30 }]]) });
  await db.update(googleSource).set({ property: "sc-domain:example.com", confirmedAt: new Date() });
  expect(await clicksOf(id)).toBeNull();
});

it("the raw answer of a reading may be gone: the page is said not to be kept", async () => {
  const id = await newFirm();
  await follows(id, "przegląd", same(4, 7));
  expect(await resultsOf(id, (await byText(id)).get("przegląd")!)).toEqual({ above: null, pack: "unknown", overview: null });
  expect(await db.$count(providerCall, eq(providerCall.siteId, id))).toBe(0);
});
