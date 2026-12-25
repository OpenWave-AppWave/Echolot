import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { fact, followedPhrase, phrase, positionReading, providerCall, providerError, run, runStep, site } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { aboveOnMap } from "./results";
import { POSITION_STEPS } from "./steps";
import { beforeOf, hasNoListing, positionsOf } from "./view";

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
const CID = "1000000000000000001";
let member: string;
let zone: string;
const ago = (days: number) => addDays(dayIn(new Date(), zone), -days);
const noon = (days: number) => localInstant(ago(days), "12:00", zone);
async function newFirm(host = "kowalski.example", values: Partial<typeof site.$inferInsert> = {}) {
  member = await newMember();
  const firm = await newSite(host, { confirmedAt: new Date(), confirmedBy: member, businessType: "local_service", city: "Kraków", locationCode: KRAKOW, ...values });
  zone = firm.timeZone;
  return firm.id;
}
type Cell = number | null | "gap";
/** A phrase read in Maps with its readings there: the last cell is of today. */
async function follows(siteId: string, text: string, cells: Cell[] = [], given: Partial<typeof followedPhrase.$inferInsert> = {}) {
  const [{ id }] = await db.insert(phrase).values({ siteId, text, country: "PL", language: "pl", origin: "idea" }).returning();
  const [row] = await db.insert(followedPhrase).values({ phraseId: id, siteId, purpose: "offer", city: "Kraków", locationCode: KRAKOW, core: true, onMaps: true, addedBy: member, addedAt: noon(300), ...given }).returning();
  const rows = cells.map((cell, i) => ({ followedId: row.id, siteId, surface: "maps" as const, day: ago(cells.length - 1 - i), ...(cell === "gap" ? { problem: "partial" } : { rank: cell, url: cell === null ? null : `https://www.google.com/maps?cid=${CID}`, depth: 40 }) }));
  if (rows.length) await db.insert(positionReading).values(rows);
  return row;
}
const same = (cell: Cell, times: number): Cell[] => Array.from({ length: times }, () => cell);
async function readToday(siteId: string, looks = 4) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "positions" }).returning();
  for (let i = 0; i < looks; i++) {
    await executeRun(id, { positions: POSITION_STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    await collectOrders();
  }
  const [step] = await db.select({ status: runStep.status, code: runStep.errorCode, run: run.status }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(and(eq(runStep.runId, id), eq(runStep.key, "read_maps")));
  return step;
}
const onMap = (siteId: string) => db.select({ text: phrase.text, rank: positionReading.rank, url: positionReading.url, problem: positionReading.problem, depth: positionReading.depth, inPack: positionReading.inPack }).from(positionReading).innerJoin(followedPhrase, eq(followedPhrase.id, positionReading.followedId)).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, "maps"))).orderBy(asc(phrase.text));
const asked = (siteId: string, endpoint: string) => db.select().from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, endpoint)));

describe("[G.5] Maps are read once a day for a firm that serves a place", () => {
  it("only its phrases of the offer, from its city, by the identifier of its listing", async () => {
    const id = await newFirm();
    const row = await follows(id, "naprawa ekspresu");
    await follows(id, "jak odkamienić", [], { purpose: "advice", onMaps: false });
    expect(await readToday(id)).toEqual({ status: "done", code: null, run: "done" });
    expect(await onMap(id)).toEqual([{ text: "naprawa ekspresu", rank: 2, url: `https://www.google.com/maps?cid=${CID}`, problem: null, depth: 24, inPack: null }]);
    const maps = await asked(id, "google_maps");
    expect(maps).toMatchObject([{ mode: "queue", cost: "0.0006", parameters: { keyword: "naprawa ekspresu", location_code: KRAKOW, language_code: "pl", device: "mobile", depth: 40, search_places: false } }]);
    // The results of both phrases are read beside it, and the two never mix.
    expect(new Set((await asked(id, "google_results")).map(({ parameters }) => parameters!.keyword))).toEqual(new Set(["naprawa ekspresu", "jak odkamienić"]));
    expect((await positionsOf(id, "maps"))!.phrases).toMatchObject([{ id: row.id, last: { rank: 2 }, collected: 1, value: null }]);
    expect((await positionsOf(id))!.phrases.find((one) => one.id === row.id)!.last!.url).toBe("https://kowalski.example/");
    const [last] = (await positionsOf(id, "maps"))!.phrases;
    expect(await aboveOnMap(last)).toEqual({ above: [{ rank: 1, title: "Serwis Rywal", url: "https://www.google.com/maps?cid=1000000000000000101" }], ours: expect.any(String) });

    // Another run of the day pays for nothing, and the listing is looked for once a week.
    expect(await readToday(id)).toMatchObject({ status: "done", code: "already_read" });
    expect([(await asked(id, "google_maps")).length, (await asked(id, "listings")).length]).toEqual([1, 1]);
    expect(await hasNoListing(id)).toBe(false);
  });

  it("a day whose answer comes from another country, or ends too early, is a gap after a second try", async () => {
    const id = await newFirm();
    await follows(id, "naprawa ekspresu");
    data.control({ result: { location_code: 2840 }, of: "google/maps" });
    expect(await readToday(id)).toMatchObject({ status: "done" });
    expect(await onMap(id)).toMatchObject([{ rank: null, url: null, problem: "wrong_place" }]);
    expect(await asked(id, "google_maps")).toHaveLength(2);
  });

  it("a map that ends early is a gap that is not paid for twice", async () => {
    const id = await newFirm();
    await follows(id, "naprawa ekspresu");
    data.control({ result: { items: [{ type: "maps_search", rank_group: 1, rank_absolute: 1, title: "Inna firma", cid: "901" }], items_count: 1, se_results_count: 0, item_types: ["maps_search"] }, of: "google/maps" });
    expect(await readToday(id)).toMatchObject({ status: "done" });
    expect(await onMap(id)).toMatchObject([{ rank: null, problem: "cut_short", depth: 1 }]);
    expect(await asked(id, "google_maps")).toHaveLength(1);
  });

  it("without a listing of its website it is known by its phone and address together; without them nothing is read, and that is said", async () => {
    const id = await newFirm("bezwizytowki.example");
    await follows(id, "naprawa ekspresu");
    // A phone alone may belong to several firms.
    const known = { siteId: id, source: "owner" as const, reference: "rozmowa", sourceDate: "2026-12-01" };
    await db.insert(fact).values({ ...known, type: "phone", value: "+48 123 456 789" });
    expect(await readToday(id)).toEqual({ status: "done", code: "no_listing", run: "done" });
    expect(await onMap(id)).toEqual([]);
    expect(await asked(id, "google_maps")).toEqual([]);
    expect(await hasNoListing(id)).toBe(true);
    // Google was read all the same.
    expect(await asked(id, "google_results")).not.toEqual([]);

    await db.insert(fact).values({ ...known, type: "address", value: "ul. Długa 5, Kraków" });
    expect(await readToday(id)).toMatchObject({ status: "done", code: null });
    expect(await onMap(id)).toMatchObject([{ rank: 2 }]);
    expect(await hasNoListing(id)).toBe(false);
  });

  it("a firm of the whole country has no Maps, and one that lost its city loses them without an error", async () => {
    const whole = await newFirm("example.pl", { businessType: "national_service" });
    await follows(whole, "projekt logo");
    expect(await readToday(whole)).toMatchObject({ status: "done", code: "no_place", run: "done" });
    expect(await positionsOf(whole, "maps")).toBeNull();

    const id = await newFirm();
    await follows(id, "naprawa ekspresu", same(2, 8));
    await db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", createdAt: noon(0) });
    expect((await positionsOf(id, "maps"))!.headline).toMatchObject({ hits: 1, of: 1 });
    await db.update(site).set({ city: null, locationCode: null }).where(eq(site.id, id));
    expect(await readToday(id)).toMatchObject({ status: "done", code: "no_place", run: "done" });
    expect([await positionsOf(id, "maps"), await beforeOf(id, noon(0), "maps")]).toEqual([null, null]);
    expect(await asked(id, "listings")).toEqual([]);
    expect((await positionsOf(id))!.phrases).toHaveLength(1);
  });
});

it("[G.5] Maps have the same median, reference and lasting change, and their headline counts the first three", async () => {
  const id = await newFirm();
  await db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", createdAt: noon(14) });
  // Seven days before point zero, the day of it, and fourteen since.
  await follows(id, "weszła", [...same(5, 7), ...same(2, 15)]);
  await follows(id, "została", [...same(1, 7), ...same(1, 10), 15, ...same(1, 4)]);
  await follows(id, "druga dziesiątka", [...same(3, 14), ...same(12, 15)]);
  // Followed before point zero, read in Maps only since.
  await follows(id, "późna", [...same("gap", 2), ...same(2, 7)]);
  const now = (await positionsOf(id, "maps"))!;
  expect(now.headline).toMatchObject({ hits: 3, of: 4, few: 0, before: { hits: 3, first: 1 }, up: 1, down: 1 });
  const at = new Map(now.phrases.map((one) => [one.text, one]));
  expect(at.get("weszła")).toMatchObject({ value: "1-3", baseline: { kind: "zero", place: "4-10", days: 7 }, verdict: { state: "changed", side: "up" } });
  expect(at.get("została")).toMatchObject({ value: "1-3", verdict: { state: "same" } });
  expect(at.get("druga dziesiątka")).toMatchObject({ value: "11-20", leftOn: expect.any(String), rivals: null });
  expect(at.get("późna")).toMatchObject({ baseline: { kind: "first", days: 7 } });
  expect(now.course.at(-1)).toMatchObject({ hits: 3, of: 4 });
  const report = (await beforeOf(id, noon(14), "maps"))!;
  expect([report.known, report.first, report.ranges.get("1-3")!.length, report.ranges.get("4-10")!.length]).toEqual([4, 1, 3, 1]);
  // The results have none of these readings.
  expect((await positionsOf(id))!.headline).toMatchObject({ of: 0, few: 4 });
});
