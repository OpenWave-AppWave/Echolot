import { afterAll, beforeEach, expect, it } from "vitest";
import { answered } from "@/test/answered";
import { newMember, newSite } from "@/test/sites";
import { db } from "./client";
import { pageReads } from "./page-read";
import { bingPage, bingSource, bingTitle, botHit, page, pageInspection, site, siteSource } from "./schema";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 9, day, hour));
const seen = async (siteId: string, isTitle = false, until = at(20)) => {
  const reads = await pageReads(siteId, [{ page: "example.com/oferta", at: at(5), isTitle }], until);
  return Object.fromEntries(Object.entries(reads).map(([key, pages]) => [key, pages && pages.size]));
};

it("[E.6] a changed page was read again when Google, Bing or a confirmed bot came after the change, and nobody knows it of a source that is not connected", async () => {
  const { id: siteId } = await newSite("example.com");
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta", studied: true }).returning();
  expect(await seen(siteId)).toEqual({ google: null, bing: null, bots: null, cited: null });
  await db.insert(siteSource).values((["gsc", "bing", "logs"] as const).map((kind) => ({ siteId, kind, state: "connected" as const })));
  const inspected = (day: string, lastCrawl: Date) => db.insert(pageInspection).values({ siteId, pageId, day, verdict: "PASS", lastCrawl });
  const bing = (day: string, lastCrawl: Date, status: number) => db.insert(bingPage).values({ siteId, pageId, day, readAt: lastCrawl, lastCrawl, status });
  let hash = 0;
  const hit = (when: Date, more: Partial<typeof botHit.$inferInsert> = {}) => db.insert(botHit).values({ siteId, hash: `${hash++}`, at: when, bot: "GPTBot", kind: "page", method: "GET", path: "/oferta", status: 200, userAgent: "x", source: "server", verdict: "verified", ...more });
  // From before the change, after the moment asked about, turned away, or not known to be the bot it says.
  await inspected("2026-10-06", at(5, 11));
  await bing("2026-10-07", at(7), 503);
  await hit(at(4));
  await hit(at(21));
  await hit(at(6), { status: 403 });
  await hit(at(6), { verdict: "unverified" });
  await hit(at(6), { path: "/cennik" });
  await hit(at(6), { path: "//oferta" });
  await hit(at(6), { host: "other.example" });
  expect(await seen(siteId)).toEqual({ google: 0, bing: 0, bots: 0, cited: null });
  await inspected("2026-10-09", at(8));
  await bing("2026-10-09", at(8), 200);
  await hit(at(8), { host: "www.example.com" });
  expect(await seen(siteId)).toEqual({ google: 1, bing: 1, bots: 1, cited: null });
});

it("the new title that a person copied from Bing proves a new copy, but only of a page whose title was changed", async () => {
  const { id: siteId } = await newSite("example.com");
  const by = await newMember();
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta", studied: true }).returning();
  await db.insert(bingSource).values({ siteId, siteUrl: "https://example.com/", sealedKey: "x", confirmedAt: at(1) });
  await db.insert(siteSource).values({ siteId, kind: "bing", state: "connected" });
  await db.insert(bingTitle).values({ siteId, pageId, at: at(9), by, said: "Naprawa ekspresów w Krakowie", today: "Naprawa ekspresów w Krakowie" });
  expect(await seen(siteId)).toMatchObject({ bing: 0 });
  expect(await seen(siteId, true)).toMatchObject({ bing: 1 });
});

it("an answer that cites the page has read it", async () => {
  const { siteId } = await answered([{ text: "Cennik.", sources: [{ url: "https://www.kowalski.example/cennik/?utm_source=chatgpt.com" }, { url: "https://kowalski.example/oferta", cited: false }] }]);
  const from = new Date(Date.now() - 60_000);
  const { cited } = await pageReads(siteId, ["kowalski.example/cennik", "kowalski.example/oferta"].map((key) => ({ page: key, at: from, isTitle: false })), new Date(Date.now() + 60_000));
  expect([...cited!]).toEqual(["kowalski.example/cennik"]);
  // Asked after the change, they cite it or not; asked only before it, nobody knows.
  const citedSince = async (at: Date) => (await pageReads(siteId, [{ page: "kowalski.example/oferta", at, isTitle: false }], new Date(Date.now() + 120_000))).cited;
  expect(await citedSince(from)).toEqual(new Set());
  expect(await citedSince(new Date(Date.now() + 60_000))).toBeNull();
});
