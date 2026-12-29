import { gzipSync } from "node:zlib";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { addDays, dayIn } from "@/lib/days";
import { db } from "@/platform/db/client";
import { phrase, positionReading, providerCall, providerError, rawResponse, run, site } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { follow } from "./follow";
import { fillTop } from "./results";
import { POSITION_STEPS } from "./steps";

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

const row = (rank: number, host: string, type = "organic") => ({ type, rank_group: rank, rank_absolute: rank, domain: host, url: `https://${host}/`, title: "Wynik" });
/** Two websites of one firm, ours, and an advertisement. */
const ITEMS = [row(1, "reklama.example", "paid"), row(1, "rywal.example"), row(2, "rywal-sklep.example"), row(3, "kowalski.example"), ...Array.from({ length: 17 }, (_, i) => row(i + 4, `inny-${i}.example`))];
const TOP = { organic: { "rywal.example": 1, "rywal-sklep.example": 2, "kowalski.example": 3, "inny-16.example": 20 }, paid: ["reklama.example"] };

async function following() {
  const by = await newMember();
  const firm = await newSite("kowalski.example", { confirmedAt: new Date(), confirmedBy: by, businessType: "national_service", locationCode: 2616, services: ["naprawa ekspresu"] });
  const [{ id }] = await db.insert(phrase).values({ siteId: firm.id, country: "PL", language: "pl", origin: "idea", text: "naprawa ekspresu" }).returning();
  expect(await follow(firm.id, by, [{ id, purpose: "offer" }])).toEqual({ ok: true });
  return firm;
}
const topsOf = async (siteId: string) => (await db.select({ day: positionReading.day, top: positionReading.top, problem: positionReading.problem }).from(positionReading).where(eq(positionReading.siteId, siteId)).orderBy(asc(positionReading.day)));
async function read(siteId: string) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "positions" }).returning();
  const look = () => executeRun(id, { positions: POSITION_STEPS.slice(0, 1) }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
  await look();
  await collectOrders();
  await look();
}

it("[J.2] a reading keeps who stood in the results, and older ones get it once from their answers", async () => {
  const firm = await following();
  data.control({ result: { items: ITEMS, items_count: ITEMS.length, item_types: ["organic", "paid"] } });
  await read(firm.id);
  const [first] = await topsOf(firm.id);
  expect(first.top).toMatchObject(TOP);

  // Readings from before it was kept: two of the last weeks, a gap, one after point zero, and one between that nobody compares.
  const today = dayIn(new Date(), firm.timeZone);
  const [{ callId, followedId }] = await db.select().from(positionReading).where(eq(positionReading.siteId, firm.id));
  const [{ id: broken }] = await db.insert(rawResponse).values({ siteId: firm.id, body: gzipSync("{}"), bytes: 2 }).returning();
  const [{ id: unreadable }] = await db.insert(providerCall).values({ endpoint: "google_results", mode: "live", siteId: firm.id, askKey: "k", shared: false, parameters: {}, state: "done", rawResponseId: broken, readAt: new Date(), settledAt: new Date() }).returning();
  await db.insert(run).values({ siteId: firm.id, kind: "point_zero", status: "done", createdAt: new Date(Date.now() - 100 * 86_400_000) });
  const old = { siteId: firm.id, followedId, surface: "google" as const, otherUrls: [], depth: 20 };
  const day = (ago: number) => addDays(today, -ago);
  await db.insert(positionReading).values([
    { ...old, day: day(98), callId }, { ...old, day: day(50), callId }, { ...old, day: day(20), callId: unreadable }, { ...old, day: day(10), callId: null }, { ...old, day: day(5), callId }, { ...old, day: day(3), problem: "partial" },
  ]);
  await fillTop(firm.id, new AbortController().signal);
  const filled = await topsOf(firm.id);
  expect(filled).toMatchObject([{ day: day(98), top: TOP }, { day: day(50), top: null }, { day: day(20), top: { unread: true } }, { day: day(10), top: { unread: true } }, { day: day(5), top: TOP }, { day: day(3), top: null }, { top: TOP }]);
  // Every row it looks for has an end, so the next reading finds none of them.
  await db.update(positionReading).set({ callId: null }).where(eq(positionReading.siteId, firm.id));
  await fillTop(firm.id, new AbortController().signal);
  expect(await topsOf(firm.id)).toEqual(filled);
}, 60_000);
