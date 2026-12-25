import { randomBytes } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { bingCopies } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { bingPage, bingSource, bingTitle, copilotRow, page, rawResponse, run, siteChange, siteProbe } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { copilotOf, importCopilot } from "./copilot";
import { keepTitle } from "./titles";

afterAll(() => db.$client.end());

const NOW = new Date("2026-12-25T12:00:00Z");
const ago = (days: number, now = NOW) => new Date(now.getTime() - days * 86_400_000);
const OLD = "Naprawa ekspresów 2025";
const NEW = "Naprawa ekspresów: cennik 2026";

async function website(connectedAt: Date | null = ago(60)) {
  const by = await newMember();
  const host = `reka-${randomBytes(4).toString("hex")}.example`;
  const { id } = await newSite(host, { confirmedAt: new Date(), timeZone: "Europe/Warsaw" });
  if (connectedAt) await db.insert(bingSource).values({ siteId: id, siteUrl: `https://${host}/`, sealedKey: "sealed", confirmedAt: connectedAt });
  const [offer, home] = await db.insert(page).values([{ siteId: id, address: "/oferta", kind: "offer" as const, studied: true }, { siteId: id, address: "/", kind: "home" as const, studied: true }]).returning();
  /** One reading of the offer page; null: a look that found it as it was. */
  const reads = async (at: Date, title: string | null, more: object = {}) => {
    const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "drift", status: "done" }).returning();
    await db.insert(siteProbe).values({ siteId: id, runId, pageId: offer.id, kind: "page", address: "/oferta", statusCode: 200, facts: title === null ? {} : { page: { title } }, at, ...more });
  };
  const changes = (at: Date, before = OLD, after = NEW) => db.insert(siteChange).values({ siteId: id, pageId: offer.id, at, field: "title", before, after, planned: false });
  const crawled = (lastCrawl: Date | null, more: object = {}) => db.insert(bingPage).values({ siteId: id, pageId: offer.id, day: "2026-12-25", readAt: ago(0.1), discovered: ago(100), lastCrawl, status: 200, ...more });
  const copied = (at: Date, said: string, today = NEW) => db.insert(bingTitle).values({ siteId: id, pageId: offer.id, at, by, said, today });
  const copy = async (until = NOW) => (await bingCopies(id, until))?.find(({ pageId }) => pageId === offer.id);
  return { id, host, by, offer, home, reads, changes, crawled, copied, copy };
}

it("[W4c] [F8.4] a copy is old when Bing last came before a reading that still showed the old title; between that and the change nobody knows", async () => {
  const site = await website();
  await site.reads(ago(20), OLD);
  await site.reads(ago(12), null);
  await site.reads(ago(8), NEW);
  await site.changes(ago(8));
  const said = async (lastCrawl: Date | null, more = {}) => {
    await db.delete(bingPage).where(eq(bingPage.siteId, site.id));
    await site.crawled(lastCrawl, more);
    return site.copy();
  };
  expect(await said(ago(15))).toMatchObject({ state: "old", said: OLD, today: NEW, reading: { rawResponseId: null } });
  expect((await said(ago(10)))!.state).toBe("untold");
  // A visit after the change proves no title.
  expect((await said(ago(3)))!.state).toBe("untold");
  expect((await said(null))!.state).toBe("untold");
  expect((await said(ago(15), { status: 404 }))!.state).toBe("untold");
  // What nobody has renewed for two weeks says nothing.
  expect((await said(ago(16), { readAt: ago(15) }))!.state).toBe("untold");
  // A run that ended before the change knew nothing of it.
  await said(ago(15), { readAt: ago(14) });
  expect((await site.copy(ago(9)))!.state).toBe("untold");
});

it("[W4c] a page that went back to its earlier title is not held as old", async () => {
  const site = await website();
  await site.reads(ago(20), OLD);
  await site.changes(ago(10));
  await site.changes(ago(5), NEW, OLD);
  await site.crawled(ago(21));
  expect((await site.copy())!.state).toBe("untold");
});

it("[F8.G] [F8.4] a copied title counts until the page changes or 90 days pass, and a run keeps what was known at its end", async () => {
  const site = await website(ago(200));
  expect((await site.copy())!.state).toBe("untold");
  await site.copied(ago(30), `${NEW} - Serwis`);
  expect(await site.copy()).toMatchObject({ state: "current", copied: { said: `${NEW} - Serwis` } });
  expect((await site.copy(ago(31)))!.state).toBe("untold");
  expect((await site.copy(new Date(ago(30).getTime() + 91 * 86_400_000)))!.state).toBe("untold");
  await site.changes(ago(5), NEW, "Zupełnie inny");
  expect((await site.copy())!.state).toBe("untold");
  expect((await site.copy(ago(6)))!.state).toBe("current");
  // The title it had before is old; one nobody knows may be written by Bing itself.
  await site.copied(ago(4), NEW, "Zupełnie inny");
  expect((await site.copy())!.state).toBe("old");
  await site.copied(ago(3), "Serwis ekspresów Kraków", "Zupełnie inny");
  expect((await site.copy())!.state).toBe("other");
  // Bing came again since.
  await site.crawled(ago(1));
  expect((await site.copy())!.state).toBe("untold");
});

it("[W4c] without a connection and without readings nothing is known of Bing", async () => {
  expect(await (await website(null)).copy()).toBeUndefined();
  const later = await website(ago(1));
  expect(await bingCopies(later.id, ago(2))).toBeNull();
  expect((await later.copy())!.state).toBe("untold");
});

it("[F8.4] a title is taken only for an offer page of this site that was read today", async () => {
  const site = await website();
  const keep = (pageId = site.offer.id, siteId = site.id) => keepTitle(siteId, pageId, NEW, site.by, NOW);
  expect(await keep()).toEqual({ ok: false, error: "bing_page_not_read" });
  await site.reads(ago(5), NEW);
  expect(await keep()).toEqual({ ok: false, error: "bing_page_not_read" });
  await site.reads(ago(0.1), null);
  expect(await keep()).toEqual({ ok: true });
  expect(await site.copy()).toMatchObject({ state: "current", today: NEW });
  expect(await keep(site.home.id)).toEqual({ ok: false, error: "bing_page_gone" });
  const other = await website();
  expect(await keep(other.offer.id)).toEqual({ ok: false, error: "bing_page_gone" });
  await site.reads(ago(0.05), null, { statusCode: 500, facts: { page: null } });
  expect(await keep()).toEqual({ ok: false, error: "bing_page_not_read" });
  const alone = await website(null);
  expect(await keep(alone.offer.id, alone.id)).toEqual({ ok: false, error: "bing_not_connected" });
});

const bytes = (text: string) => new TextEncoder().encode(text);

it("[F9.5] days are stored once: a newer file replaces them and the difference is counted, a missing day is named and never zero", async () => {
  const { id, by } = await website(null);
  const give = (text: string, now = NOW) => importCopilot(id, bytes(text), null, by, now);
  expect(await give("Date,Citations,Cited Pages\n2026-12-18,5,2\n2026-12-19,7,3\n2026-12-21,1,1", ago(2))).toEqual({ ok: true, report: "daily", rows: 3, added: 3, changed: 0 });
  expect(await give("Date,Citations\n2026-12-21,4\n2026-12-19,7\n2026-12-22,2")).toEqual({ ok: true, report: "daily", rows: 3, added: 1, changed: 1 });
  const { daily, reports } = await copilotOf(id, NOW);
  expect(daily).toMatchObject({ from: "2026-11-25", to: "2026-12-22", now: { citations: 18, days: 4 }, before: null, missing: ["2026-12-20"] });
  expect(daily!.days.map(({ day, citations }) => [day, citations])).toEqual([["2026-12-18", 5], ["2026-12-19", 7], ["2026-12-21", 4], ["2026-12-22", 2]]);
  expect(reports.map(({ last, isLate }) => [last?.changed, isLate])).toEqual([[1, false], [undefined, false], [undefined, false]]);
  expect((await copilotOf(id, new Date(NOW.getTime() + 14.5 * 86_400_000))).reports[0].isLate).toBe(true);
  // The file itself is kept.
  const raws = await db.select().from(rawResponse).where(eq(rawResponse.siteId, id));
  expect(raws).toHaveLength(2);
  expect(JSON.parse(gunzipSync(raws[0].body).toString())).toMatchObject({ text: expect.stringContaining("Citations") });
  expect(raws[0].about).toMatchObject({ source: "copilot", report: "daily" });
  // A refused file leaves everything as it was.
  expect(await give("Date,Citations\n2026-12-18,9\n2026-12-19,x")).toMatchObject({ ok: false, error: "copilot_row" });
  expect((await copilotOf(id, NOW)).daily!.now.citations).toBe(18);
});

it("[F9.5] a file without days asks for its period, and two files stand beside each other and are never added", async () => {
  const { id, host, by } = await website(null);
  const text = (count: number) => `Page,Citations\nhttps://www.${host}/oferta,${count}\nhttps://${host}/${count},1`;
  const give = (count: number, period: { from: string; to: string } | null, now = NOW) => importCopilot(id, bytes(text(count)), period, by, now);
  expect(await give(5, null)).toEqual({ ok: false, error: "copilot_period", asks: "pages" });
  expect(await give(5, { from: "2026-12-10", to: "2026-12-01" })).toMatchObject({ error: "copilot_period" });
  expect(await give(5, { from: "2026-12-10", to: "2026-12-27" })).toMatchObject({ error: "copilot_period" });
  expect(await db.$count(copilotRow, eq(copilotRow.siteId, id))).toBe(0);
  expect(await give(5, { from: "2026-11-01", to: "2026-11-30" }, ago(1))).toMatchObject({ ok: true, added: 2 });
  expect(await give(8, { from: "2026-12-01", to: "2026-12-24" })).toMatchObject({ ok: true });
  expect((await copilotOf(id, NOW)).pages).toMatchObject({ from: "2026-12-01", count: 2, previous: { from: "2026-11-01", count: 2 }, top: [{ citations: 8, before: 5 }, { citations: 1, before: null }] });
});

it("[F9.5] a file in UTF-16 is read, and one that is no text is refused", async () => {
  const { id, by } = await website(null);
  const utf16 = Buffer.from("\ufeffDate\tCitations\r\n2026-12-20\t3\r\n", "utf16le");
  expect(await importCopilot(id, utf16, null, by, NOW)).toMatchObject({ ok: true, rows: 1 });
  expect(await importCopilot(id, new Uint8Array([0x50, 0x4b, 3, 4, 0xff, 0xfe]), null, by, NOW)).toEqual({ ok: false, error: "copilot_not_csv" });
  expect(await importCopilot(id, new Uint8Array(900_001), null, by, NOW)).toEqual({ ok: false, error: "copilot_too_large" });
});

it("[W4c] [F8.G] a title the page had before never passes for today's, though it differs only after a dash or is cut", async () => {
  const site = await website();
  const [old, now] = ["Naprawa ekspresów w Krakowie", "Naprawa ekspresów w Krakowie - cennik 2026"];
  await site.changes(ago(8), old, now);
  for (const [said, state] of [[old, "old"], ["Naprawa ekspresów w Krakowie ...", "other"]]) {
    await db.delete(bingTitle).where(eq(bingTitle.siteId, site.id));
    await site.copied(ago(1), said, now);
    expect((await site.copy())!.state).toBe(state);
  }
});

it("[W4c] a visit on the day of the change proves nothing, as Bing may give the day and no time", async () => {
  const site = await website();
  await site.reads(ago(20), OLD);
  await site.reads(ago(8), NEW);
  await site.changes(ago(8));
  await site.crawled(ago(8.2));
  expect((await site.copy())!.state).toBe("untold");
});
