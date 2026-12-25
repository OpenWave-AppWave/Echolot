import { and, asc, eq, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { followedPhrase, googleSource, phrase, positionReading, providerCall, providerError, run, runPlan, runStep, searchRow, site } from "@/platform/db/schema";
import { askNow, collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { siteFlows } from "@/platform/runs/flow-data";
import { startDuePlans, startRun } from "@/platform/runs/start-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { autoReadingsAction } from "./actions/readings";
import { follow, stopFollowing } from "./follow";
import { planPositions } from "./plan";
import { candidates, collect } from "./propose";
import { POSITION_STEPS } from "./steps";
import { positionsOf } from "./view";

const admin = vi.hoisted(() => ({ is: true }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({
  requireAdmin: async () => {
    if (!admin.is) throw new Error("not an admin");
  },
}));

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  data.control({ reset: true });
  for (const table of [providerError, site, runPlan]) await db.delete(table);
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});

let member: string;
/** Not a firm of one city: what is read in Maps has its own tests. */
const newFirm = async (values: Partial<typeof site.$inferInsert> = {}) => {
  member = await newMember();
  return newSite("kowalski.example", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: member, businessType: "national_service", city: "Kraków", locationCode: 1011367, services: ["naprawa ekspresu"], ...values });
};
type Phrase = Partial<typeof phrase.$inferInsert> & { text: string };
const add = async (siteId: string, rows: (string | Phrase)[]) => db.insert(phrase).values(rows.map((one) => ({ siteId, country: "PL", language: "pl", origin: "idea" as const, ...(typeof one === "string" ? { text: one } : one) }))).returning();
const choose = (siteId: string, rows: { id: string }[], purpose: "offer" | "advice" = "offer") => follow(siteId, member, rows.map(({ id }) => ({ id, purpose })));
/** A firm that follows these phrases. */
async function following(texts: string[], values?: Partial<typeof site.$inferInsert>) {
  const firm = await newFirm(values);
  expect(await choose(firm.id, await add(firm.id, texts))).toEqual({ ok: true });
  return firm;
}
const followed = (siteId: string) => db.select({ id: followedPhrase.id, text: phrase.text, purpose: followedPhrase.purpose, city: followedPhrase.city, locationCode: followedPhrase.locationCode, core: followedPhrase.core, onMaps: followedPhrase.onMaps, endedAt: followedPhrase.endedAt }).from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(eq(followedPhrase.siteId, siteId)).orderBy(asc(followedPhrase.addedAt), asc(phrase.text));
const readings = (siteId: string) => db.select({ text: phrase.text, day: positionReading.day, rank: positionReading.rank, url: positionReading.url, problem: positionReading.problem, depth: positionReading.depth, callId: positionReading.callId }).from(positionReading).innerJoin(followedPhrase, eq(followedPhrase.id, positionReading.followedId)).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(eq(positionReading.siteId, siteId)).orderBy(asc(positionReading.day), asc(phrase.text));
const calls = (siteId: string) => db.$count(providerCall, eq(providerCall.siteId, siteId));
const pointZero = (siteId: string, status: "done" | "failed" | "running" = "done") => db.insert(run).values({ siteId, kind: "point_zero", status });

const started = async (siteId: string, createdAt?: Date) => (await db.insert(run).values({ siteId, kind: "positions", ...(createdAt && { createdAt }) }).returning())[0].id;
const look = (runId: string) => executeRun(runId, { positions: POSITION_STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
/** One look orders, the round fetches, the next one stores. */
async function go(runId: string, looks = 2) {
  for (let i = 0; i < looks; i++) {
    await look(runId);
    await collectOrders();
  }
  await look(runId);
  return (await db.select({ status: run.status, step: runStep.status, code: runStep.errorCode }).from(run).leftJoin(runStep, and(eq(runStep.runId, run.id), eq(runStep.key, "read_positions"))).where(eq(run.id, runId)))[0];
}
const places = (n: number, own?: number) => Array.from({ length: n }, (_, i) => { const host = i + 1 === own ? "kowalski.example" : `inny-${i}.example`; return { type: "organic", rank_group: i + 1, rank_absolute: i + 1, domain: host, url: `https://${host}/`, title: "Wynik" }; });
const showing = (n: number, own?: number) => ({ result: { items: places(n, own), items_count: n, item_types: ["organic"] } });

describe("[G.1] the phrases to follow are proposed by the app and chosen by a person", () => {
  it("come from the services and city, the question set, Search Console and the ranked phrases, each with its source", async () => {
    const firm = await newFirm();
    await add(firm.id, [
      { text: "ile kosztuje naprawa ekspresu", intent: "informational", service: "naprawa ekspresu" },
      { text: "serwis kowalski opinie" }, // the firm's own name
      { text: "kowalski logowanie", intent: "navigational" },
      { text: "tani ekspres opinie", origin: "made" }, // nobody is known to type it
      { text: "serwis jury", intent: "commercial", readAt: new Date(), months: Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, volume: 40 })) },
    ]);
    await db.insert(googleSource).values({ siteId: firm.id, kind: "gsc", dataProperty: "sc-domain:kowalski.example" });
    const shown = (query: string, impressions: number, day = "2026-12-20") => ({ siteId: firm.id, day, scope: "all" as const, grain: "query" as const, keys: [query], clicks: 0, impressions });
    await db.insert(searchRow).values([shown("czyszczenie ekspresów", 50), shown("czyszczenie ekspresow", 90), shown("czyszczenie ekspresów", 70, "2026-12-19"), shown("site:kowalski.example", 900), shown("serwis kowalski", 800), shown("dawna fraza", 999, "2026-08-01")]);
    expect(await collect(firm.id)).toEqual({ ok: true, ranked: true });
    expect((await candidates(firm.id)).map(({ text, origin, purpose, service, impressions }) => [text, origin, purpose, service, impressions])).toEqual([
      ["naprawa ekspresu", "made", "offer", "naprawa ekspresu", null],
      ["naprawa ekspresu kraków", "made", "offer", "naprawa ekspresu", null],
      // With and without Polish letters it is one phrase: the one shown more often stands for both.
      ["czyszczenie ekspresów", "search_console", "offer", null, 120],
      ["serwis jury", "idea", "offer", null, null],
      ["serwis ekspresów", "ranked", "offer", null, null],
      ["ile kosztuje naprawa ekspresu", "idea", "advice", "naprawa ekspresu", null],
    ]);
    // The provider is asked once a week.
    const paid = await calls(firm.id);
    await collect(firm.id);
    expect(await calls(firm.id)).toBe(paid);
  });

  it("are proposed without the provider's list when it fails, and that is said", async () => {
    const firm = await newFirm();
    data.control({ code: { status: 40501, at: "task" }, of: "ranked_keywords" });
    expect(await collect(firm.id)).toEqual({ ok: true, ranked: false });
    expect((await candidates(firm.id)).map(({ text }) => text)).toEqual(["naprawa ekspresu", "naprawa ekspresu kraków"]);
  });

  it("need a confirmed profile", async () => {
    const firm = await newFirm({ confirmedAt: null, confirmedBy: null, status: "setup" });
    expect(await collect(firm.id)).toEqual({ ok: false, error: "profile_not_confirmed" });
    expect(await candidates(firm.id)).toEqual([]);
  });

  it("chosen, they are the core, each in the firm's place, and the first reading is planned now", async () => {
    const firm = await newFirm();
    const rows = await add(firm.id, [...Array.from({ length: 21 }, (_, i) => `fraza ${i}`), "poradnik"]);
    expect(await follow(firm.id, member, rows.map(({ id, text }) => ({ id, purpose: text === "poradnik" ? "advice" : "offer" })))).toEqual({ ok: true });
    const all = await followed(firm.id);
    expect(all).toHaveLength(22);
    expect(all.every(({ core, city, locationCode }) => core && city === "Kraków" && locationCode === 1011367)).toBe(true);
    // Maps are read for 20 phrases of the offer.
    expect(all.filter(({ onMaps }) => onMaps)).toHaveLength(20);
    const [plan] = await db.select().from(runPlan).where(eq(runPlan.siteId, firm.id));
    expect(plan).toMatchObject({ kind: "positions" });
    expect(Math.abs(plan.startsAt.getTime() - Date.now())).toBeLessThan(10_000);
    // Nothing chosen twice, and those that differ by Polish letters only are one.
    expect(await choose(firm.id, [rows[0], ...(await add(firm.id, ["ekspres łódź", "ekspres lodz"]))])).toEqual({ ok: true });
    expect(await followed(firm.id)).toHaveLength(23);
  });

  it("are 200 at most, and only of this website", async () => {
    const firm = await following(Array.from({ length: 199 }, (_, i) => `fraza ${i}`));
    const [a, b] = await add(firm.id, ["druga", "trzecia"]);
    expect(await choose(firm.id, [a, b])).toEqual({ ok: false, error: "too_many_phrases" });
    expect(await choose(firm.id, [a])).toEqual({ ok: true });
    expect(await choose(firm.id, [b])).toEqual({ ok: false, error: "too_many_phrases" });
    const other = await newSite("example.pl");
    expect(await choose(other.id, [a])).toEqual({ ok: false, error: "phrases_changed" });
  });

  it("after point zero the core stays as it is, and a phrase added later is not of it", async () => {
    const firm = await following(["pierwsza", "druga"]);
    const [second, first] = await followed(firm.id);
    expect(await stopFollowing(firm.id, first.id)).toEqual({ ok: true });
    await pointZero(firm.id, "failed");
    expect(await choose(firm.id, await add(firm.id, ["trzecia"]))).toEqual({ ok: true });
    await pointZero(firm.id, "running");
    expect(await stopFollowing(firm.id, second.id)).toEqual({ ok: false, error: "phrase_is_core" });
    expect(await choose(firm.id, await add(firm.id, ["czwarta"]))).toEqual({ ok: true });
    const now = await followed(firm.id);
    expect(now.map(({ text, core, endedAt }) => [text, core, !endedAt])).toEqual(expect.arrayContaining([["druga", true, true], ["pierwsza", true, false], ["trzecia", true, true], ["czwarta", false, true]]));
    expect(await stopFollowing(firm.id, now.find(({ text }) => text === "czwarta")!.id)).toEqual({ ok: true });
    // Nobody else's site ends it.
    const other = await newSite("example.pl");
    await stopFollowing(other.id, second.id);
    expect((await followed(firm.id)).find(({ text }) => text === "druga")!.endedAt).toBeNull();
  });

  it("the first list chosen after point zero is still the core", async () => {
    const firm = await newFirm();
    await pointZero(firm.id);
    await choose(firm.id, await add(firm.id, ["pierwsza"]));
    expect(await followed(firm.id)).toMatchObject([{ core: true }]);
  });
});

describe("[G.2] every phrase is read once a day", () => {
  it("one row for a phrase and a day, with the place, the page and the answer; asked for a phone, the city and 20 places", async () => {
    const firm = await following(["naprawa ekspresu", "przegląd"]);
    data.control(showing(20, 5));
    const runId = await started(firm.id);
    expect(await go(runId)).toMatchObject({ status: "done" });
    const day = dayIn(new Date(), firm.timeZone);
    const rows = await readings(firm.id);
    expect(rows).toMatchObject([{ text: "naprawa ekspresu", day, rank: 5, url: "https://kowalski.example/", problem: null }, { text: "przegląd", day, rank: 5 }]);
    expect(rows.every(({ callId }) => callId)).toBe(true);
    const [call] = await db.select().from(providerCall).where(eq(providerCall.siteId, firm.id));
    expect(call).toMatchObject({ mode: "queue", parameters: { location_code: 1011367, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: false } });
    // A second run of the day asks nothing and changes nothing.
    const paid = await calls(firm.id);
    data.control(showing(20, 1));
    expect(await go(await started(firm.id))).toMatchObject({ status: "done" });
    expect(await calls(firm.id)).toBe(paid);
    expect(await readings(firm.id)).toEqual(rows);
  });

  it("outside 20 needs 20 places; a shorter answer is a gap", async () => {
    const firm = await following(["przegląd"]);
    data.control(showing(20));
    await go(await started(firm.id));
    expect(await readings(firm.id)).toMatchObject([{ rank: null, problem: null, depth: 20 }]);
    const other = await following(["przegląd", "naprawa"], { host: "example.pl" });
    data.control(showing(7));
    await go(await started(other.id));
    expect(await readings(other.id)).toMatchObject([{ rank: null, problem: "cut_short", depth: 7 }, { problem: "cut_short" }]);
    // Each was asked for once more before it became a gap.
    expect(await calls(other.id)).toBe(4);
  });

  it("an answer that failed is asked for once more; twice, it is a gap, and another run of the day does not pay again", async () => {
    const firm = await following(["przegląd"]);
    data.control({ result: { items: [{ type: "organic" }], items_count: 1 } });
    expect(await go(await started(firm.id), 3)).toMatchObject({ status: "done" });
    expect(await readings(firm.id)).toMatchObject([{ rank: null, problem: "not_understood" }]);
    expect(await calls(firm.id)).toBe(2);
    data.control(showing(20, 3));
    expect(await go(await started(firm.id), 3)).toMatchObject({ status: "done" });
    expect(await readings(firm.id)).toMatchObject([{ rank: null, problem: "not_understood" }]);
    expect(await calls(firm.id)).toBe(2);
  });

  it("an answer from another country is a gap, never a place", async () => {
    const firm = await following(["przegląd"]);
    data.control({ result: { location_code: 2840, items: places(20, 1), items_count: 20 } });
    expect(await go(await started(firm.id), 3)).toMatchObject({ status: "done" });
    expect(await readings(firm.id)).toMatchObject([{ rank: null, url: null, problem: "wrong_place" }]);
  });

  it("a day that is over orders nothing, and what is still out is a gap of that day", async () => {
    const firm = await following(["przegląd"]);
    const yesterday = new Date(Date.now() - 86_400_000);
    await db.update(followedPhrase).set({ addedAt: new Date(yesterday.getTime() - 1000) });
    const runId = await started(firm.id, yesterday);
    expect(await go(runId, 0)).toMatchObject({ status: "done" });
    expect(await calls(firm.id)).toBe(0);
    expect(await readings(firm.id)).toMatchObject([{ day: dayIn(yesterday, firm.timeZone), rank: null, problem: "not_in_time" }]);
  });

  it("an answer read after the day is not that day's", async () => {
    const firm = await following(["przegląd"]);
    const runId = await started(firm.id);
    data.control(showing(20, 2));
    await look(runId);
    await collectOrders();
    // The clock passes midnight between the order and its answer.
    await db.update(run).set({ createdAt: sql`created_at - interval '1 day'` }).where(eq(run.id, runId));
    await db.update(followedPhrase).set({ addedAt: sql`added_at - interval '2 days'` });
    await look(runId);
    expect(await readings(firm.id)).toMatchObject([{ rank: null, problem: "not_in_time" }]);
  });

  it("a page that the audit read the same day is not paid for again", async () => {
    const firm = await following(["naprawa ekspresu", "przegląd"]);
    data.control(showing(20, 4));
    const audit = await askNow({ endpoint: "google_results", params: { keyword: "naprawa ekspresu", location_code: 1011367, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: true, people_also_ask_click_depth: 2 }, rhythm: "monthly" }, { siteId: firm.id });
    await askNow({ endpoint: "google_results", params: { keyword: "przegląd", location_code: 2616, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: true }, rhythm: "monthly" }, { siteId: firm.id });
    await go(await started(firm.id));
    const rows = await readings(firm.id);
    expect(rows).toMatchObject([{ rank: 4, callId: audit.callId }, { rank: 4 }]);
    // The other was read for the whole country, which is another place: it is asked.
    expect(await calls(firm.id)).toBe(3);
  });

  it("a phrase that is added or ended while a run goes changes nothing in it", async () => {
    const firm = await following(["pierwsza", "druga"]);
    const runId = await started(firm.id);
    data.control(showing(20, 2));
    await look(runId);
    await stopFollowing(firm.id, (await followed(firm.id)).find(({ text }) => text === "druga")!.id);
    await choose(firm.id, await add(firm.id, ["trzecia"]));
    expect(await go(runId)).toMatchObject({ status: "done" });
    expect((await readings(firm.id)).map(({ text }) => text)).toEqual(["druga", "pierwsza"]);
    await stopFollowing(firm.id, (await followed(firm.id)).find(({ text }) => text === "pierwsza")!.id);
    await stopFollowing(firm.id, (await followed(firm.id)).find(({ text }) => text === "trzecia")!.id);
    expect(await go(await started(firm.id), 0)).toMatchObject({ status: "done", code: "no_phrases" });
  });
});

describe("[G.2] the daily reading is planned", () => {
  const planned = async (siteId: string) => (await db.select().from(runPlan).where(eq(runPlan.siteId, siteId)))[0]?.startsAt;
  it("at six where the site is, at once when that has passed, and once a day", async () => {
    const firm = await following(["przegląd"], { timeZone: "Europe/Warsaw" });
    const today = dayIn(new Date(), firm.timeZone);
    const at = (day: string, time: string) => localInstant(day, time, firm.timeZone);
    const plan = async (now: Date) => {
      await db.delete(runPlan);
      await planPositions(now);
      return planned(firm.id);
    };
    expect(await plan(at(today, "03:00"))).toEqual(at(today, "06:00"));
    expect(await plan(at(today, "09:30"))).toEqual(at(today, "09:30"));
    // What is planned already stays.
    await planPositions(at(today, "10:30"));
    expect(await planned(firm.id)).toEqual(at(today, "09:30"));
    await started(firm.id, at(today, "09:30"));
    expect(await plan(at(today, "10:30"))).toEqual(at(addDays(today, 1), "06:00"));
    await stopFollowing(firm.id, (await followed(firm.id))[0].id);
    expect(await plan(at(today, "10:30"))).toBeUndefined();
  });

  it("a firm that moved starts a new history in its new place, and the old one stays", async () => {
    const firm = await following(["przegląd"]);
    data.control(showing(20, 2));
    await go(await started(firm.id));
    await db.update(site).set({ city: "Warszawa", locationCode: 1011615 }).where(eq(site.id, firm.id));
    await planPositions();
    await planPositions();
    const all = await followed(firm.id);
    expect(all).toMatchObject([{ city: "Kraków", endedAt: expect.any(Date) }, { city: "Warszawa", locationCode: 1011615, core: true, onMaps: true, endedAt: null }]);
    const of = await db.select({ id: positionReading.followedId }).from(positionReading).where(eq(positionReading.siteId, firm.id));
    expect(of).toEqual([{ id: all[0].id }]);
    // Without a city it is read for the country, and nothing fails.
    await db.update(site).set({ city: null, locationCode: null }).where(eq(site.id, firm.id));
    await planPositions();
    expect((await followed(firm.id)).filter(({ endedAt }) => !endedAt)).toMatchObject([{ city: null, locationCode: 2616 }]);
  });
});

it("the database refuses a reading that says two things, and a phrase followed twice; all go with the website", async () => {
  const firm = await following(["przegląd"]);
  const [one] = await db.select().from(followedPhrase);
  const row = { followedId: one.id, siteId: firm.id, surface: "google" as const, day: "2026-12-20" };
  const refused = (values: object) => expect(db.insert(positionReading).values({ ...row, ...values })).rejects.toThrow();
  await refused({ rank: 1 });
  await refused({ rank: 21, url: "https://example.pl/" });
  await refused({ rank: 1, url: "https://example.pl/", problem: "partial" });
  await refused({ inPack: true, problem: "partial" });
  await expect(db.insert(followedPhrase).values({ phraseId: one.phraseId, siteId: firm.id, purpose: "offer", locationCode: 1, core: true, onMaps: false, addedBy: member })).rejects.toThrow();
  await expect(db.update(followedPhrase).set({ purpose: "advice" })).rejects.toThrow();
  await db.insert(positionReading).values([{ ...row, rank: 1, url: "https://example.pl/" }, { ...row, surface: "maps", problem: "partial" }]);
  await db.delete(site).where(eq(site.id, firm.id));
  expect([await db.$count(followedPhrase), await db.$count(positionReading)]).toEqual([0, 0]);
});

it("[E.3] audit zero does not wait for positions: with phrases followed and nothing read it starts", async () => {
  const boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue("run-point-zero");
  try {
    const firm = await following(["przegląd"]);
    expect(await startRun(boss, { siteId: firm.id, kind: "point_zero" })).toMatchObject({ ok: true });
    expect(await readings(firm.id)).toEqual([]);
  } finally {
    await boss.stop({ graceful: false });
  }
});

it("a paused website starts no paid reading and announces none, and one follows when it is on again", async () => {
  const { id } = await following(["naprawa ekspresu kraków"]);
  await db.update(site).set({ autoPausedAt: new Date() }).where(eq(site.id, id));
  const boss = new PgBoss(process.env.DATABASE_URL!);
  await boss.start();
  await boss.createQueue("run-positions");
  await boss.createQueue("run-bing");
  try {
    await db.insert(runPlan).values({ siteId: id, kind: "bing", startsAt: new Date() });
    const later = new Date(Date.now() + 86_400_000);
    await startDuePlans(boss, later);
    // What costs nothing still starts.
    const kinds = async () => (await db.select({ kind: run.kind }).from(run).where(eq(run.siteId, id))).map(({ kind }) => kind);
    expect(await kinds()).toEqual(["bing"]);
    expect(await db.$count(runPlan, eq(runPlan.siteId, id))).toBe(1);
    const [flow] = await siteFlows([id]);
    expect(flow.rows.filter((row) => row.kind === "plan")).toEqual([]);
    const [{ timeZone }] = await db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, id));
    expect((await positionsOf(id))!.pausedSince).toBe(dayIn(new Date(), timeZone));
    await db.update(site).set({ autoPausedAt: null }).where(eq(site.id, id));
    await startDuePlans(boss, later);
    expect((await kinds()).sort()).toEqual(["bing", "positions"]);
    expect((await positionsOf(id))!.pausedSince).toBeNull();
  } finally {
    await boss.stop({ graceful: false });
  }
});

it("only an administrator turns the readings off and on, and the day they were turned off stays", async () => {
  const { id } = await newFirm();
  const pausedAt = async () => (await db.select({ at: site.autoPausedAt }).from(site).where(eq(site.id, id)))[0].at;
  admin.is = false;
  await expect(autoReadingsAction(id, false)).rejects.toThrow("not an admin");
  admin.is = true;
  expect(await pausedAt()).toBeNull();
  expect(await autoReadingsAction(id, false)).toEqual({ ok: true });
  const first = await pausedAt();
  expect(first).not.toBeNull();
  await autoReadingsAction(id, false);
  expect(await pausedAt()).toEqual(first);
  await autoReadingsAction(id, true);
  expect(await pausedAt()).toBeNull();
  expect(await autoReadingsAction(crypto.randomUUID(), false)).toEqual({ ok: false, error: "site_gone" });
});

it("a reading under way when the readings are turned off orders nothing more, and keeps what was ordered", async () => {
  const { id } = await following(["naprawa ekspresu kraków"]);
  const off = () => db.update(site).set({ autoPausedAt: new Date() }).where(eq(site.id, id));
  // Nothing was ordered yet: the step is passed over.
  const untouched = await started(id);
  await off();
  expect(await go(untouched)).toMatchObject({ step: "done", code: "readings_off" });
  expect(await calls(id)).toBe(0);
  expect(await readings(id)).toEqual([]);
  // Ordered before the switch: the paid answer is stored, and nothing is ordered for the phrase that came too late.
  await db.update(site).set({ autoPausedAt: null }).where(eq(site.id, id));
  const under = await started(id);
  await look(under);
  const ordered = await calls(id);
  expect(ordered).toBeGreaterThan(0);
  await off();
  await collectOrders();
  await look(under);
  expect(await calls(id)).toBe(ordered);
  expect(await readings(id)).toHaveLength(1);
  // Started by a member after the switch, it reads as always.
  await db.delete(positionReading).where(eq(positionReading.siteId, id));
  await go(await started(id, new Date(Date.now() + 1000)));
  expect(await readings(id)).toHaveLength(1);
});
