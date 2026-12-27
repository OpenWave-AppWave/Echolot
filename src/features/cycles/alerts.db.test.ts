import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDays } from "@/lib/days";
import { db } from "@/platform/db/client";
import { botHit, logDay, page, pageInspection, run, site, siteChange, siteOutage, siteSource, siteVisit } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { alertsOf } from "./alerts";
import { markVisit, sinceOf } from "./visits";

beforeEach(() => db.delete(site));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const NOW = new Date("2026-12-20T12:00:00Z");
const DAY = 24;
// Without a second measurement nothing is compared.
const DEPS = { compare: async () => ({ state: "unread" as const }) };
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const day = (days: number) => addDays("2026-12-20", -days);

async function measured(status: "done" | "running" = "done") {
  const { id: siteId } = await newSite("wzor.example", { timeZone: "UTC", probedAt: NOW });
  await db.insert(run).values({ siteId, kind: "point_zero", status, createdAt: ago(41 * DAY), finishedAt: status === "done" ? ago(40 * DAY) : null });
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta", kind: "offer", studied: true }).returning();
  return { siteId, pageId };
}
const change = (siteId: string, pageId: string | null, hours: number, more: Partial<typeof siteChange.$inferInsert> = {}) => db.insert(siteChange).values({ siteId, pageId, at: ago(hours), field: "title", before: "a", after: "b", planned: false, ...more });
const codes = async (siteId: string, now = NOW) => (await alertsOf(siteId, DEPS, now)).map(({ code }) => code);

describe("[F9.7] an alert", () => {
  it("stands for every change nobody marked, for 30 days, and none before point zero has ended", async () => {
    const { siteId, pageId } = await measured();
    await change(siteId, pageId, 5);
    await change(siteId, null, 6, { field: "robots" });
    await change(siteId, pageId, 7, { markedAt: NOW });
    await change(siteId, pageId, 8, { planned: true, markedAt: NOW });
    await change(siteId, pageId, 9, { field: "date" });
    await change(siteId, pageId, 31 * DAY);
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([
      { code: "change", since: ago(5), values: { field: "title", page: "/oferta" }, changeId: expect.any(String) },
      { code: "change", since: ago(6), values: { field: "robots", page: "" } },
    ]);
    await db.update(run).set({ finishedAt: ago(5.5) });
    expect(await codes(siteId)).toEqual(["change"]);
    await db.update(run).set({ status: "running", finishedAt: null });
    expect(await codes(siteId)).toEqual([]);
  });

  it("names an offer page that two inspections in a row did not find in the index", async () => {
    const { siteId, pageId } = await measured();
    const inspected = (days: number, verdict: string) => db.insert(pageInspection).values({ siteId, pageId, day: day(days), verdict });
    await db.insert(siteSource).values({ siteId, kind: "gsc", state: "connected" });
    await inspected(9, "PASS");
    await inspected(2, "NEUTRAL");
    expect(await codes(siteId)).toEqual([]);
    await inspected(1, "FAIL");
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([{ code: "out_of_index", since: new Date(`${day(2)}T00:00:00Z`), raisedAt: new Date(`${day(0)}T00:00:00Z`), values: { page: "/oferta" }, href: `/sites/${siteId}/traffic` }]);
    await inspected(0, "PASS");
    expect(await codes(siteId)).toEqual([]);
  });

  let hash = 0;
  const hit = (siteId: string, hours: number, more: Partial<typeof botHit.$inferInsert> = {}) => db.insert(botHit).values({ siteId, hash: `h${hash++}`, at: ago(hours), bot: "OAI-SearchBot", kind: "page", method: "GET", path: "/oferta/?utm_source=x", status: 403, userAgent: "x", source: "server", verdict: "verified", ...more });

  it("[F8.1] stands when confirmed bots got two errors on a known page within a day", async () => {
    const { siteId } = await measured();
    await hit(siteId, 3);
    await hit(siteId, 25);
    await hit(siteId, 2, { verdict: "unverified" });
    await hit(siteId, 2, { status: 499 });
    await hit(siteId, 2, { path: "/wp-login.php" });
    expect(await codes(siteId)).toEqual([]);
    // A page that is gone and a failure turn nobody away.
    await hit(siteId, 1, { status: 404 });
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([{ code: "bot_errors", since: ago(3), raisedAt: ago(1), values: { from: "logs", count: 2 } }]);
    await hit(siteId, 0.5, { status: 429 });
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([{ code: "bots_refused", since: ago(3), raisedAt: ago(0.5), values: { from: "logs", count: 2 } }]);
  });

  it("stands when the logs hold seven days without a confirmed bot, and not when a day is missing", async () => {
    const { siteId } = await measured();
    await hit(siteId, 9 * DAY, { status: 200 });
    await hit(siteId, 2 * DAY, { status: 200, verdict: "spoofed" });
    for (const days of [1, 2, 3, 4, 5, 6]) await db.insert(logDay).values({ siteId, day: day(days), receivedAt: NOW });
    expect(await codes(siteId)).toEqual([]);
    await db.insert(logDay).values({ siteId, day: day(7), receivedAt: NOW });
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([{ code: "no_bot_visits", since: ago(9 * DAY), raisedAt: new Date(`${day(1)}T00:00:00Z`) }]);
    await hit(siteId, 6 * DAY, { status: 200 });
    expect(await codes(siteId)).toEqual([]);
  });

  it("[U.1] is not raised about missing bots while one came that could not be confirmed", async () => {
    const { siteId } = await measured();
    for (const days of [1, 2, 3, 4, 5, 6, 7]) await db.insert(logDay).values({ siteId, day: day(days), receivedAt: NOW });
    expect(await codes(siteId)).toEqual(["no_bot_visits"]);
    await hit(siteId, 3 * DAY, { status: 200, verdict: "unverified" });
    expect(await codes(siteId)).toEqual([]);
  });

  it("[S.5] about bots that never came keeps its day from one day to the next", async () => {
    const { siteId } = await measured();
    for (const days of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12]) await db.insert(logDay).values({ siteId, day: day(days), receivedAt: NOW });
    const told = { code: "no_bot_visits", since: new Date(`${day(9)}T00:00:00Z`), isDay: true, raisedAt: new Date(`${day(2)}T00:00:00Z`) };
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([told]);
    expect(await alertsOf(siteId, DEPS, ago(-DAY))).toMatchObject([told]);
  });

  it("[U.2] about an outage is not raised when a second place got in, nor kept when nobody has looked for a while", async () => {
    const { siteId } = await measured();
    await db.insert(siteOutage).values({ siteId, agent: "browser", since: ago(2), confirmedAt: ago(1.9) });
    expect(await codes(siteId)).toEqual(["outage"]);
    expect(await codes(siteId, ago(-1))).toEqual([]);
    await db.update(siteOutage).set({ second: "no_block_seen" });
    expect(await codes(siteId)).toEqual([]);
  });

  it("what stops visitors comes first", async () => {
    const { siteId, pageId } = await measured();
    await change(siteId, pageId, 1);
    await db.insert(siteOutage).values({ siteId, agent: "browser", since: ago(2), confirmedAt: ago(1.9) });
    expect(await codes(siteId)).toEqual(["outage", "change"]);
  });
});

describe("[S.5] since the last visit", () => {
  it("counts from the visit before this one, however often the page is drawn again", async () => {
    const [{ siteId }, userId] = [await measured(), await newMember()];
    const since = async (hours: number) => (await sinceOf(siteId, userId, DEPS, ago(hours))).since;
    expect(await since(50)).toBeNull();
    await markVisit(siteId, userId, ago(50));
    expect(await since(49.5)).toBeNull();
    expect(await since(10)).toEqual(ago(50));
    await markVisit(siteId, userId, ago(10));
    await markVisit(siteId, userId, ago(9.5));
    expect(await since(9.5)).toEqual(ago(50));
    expect(await since(1)).toEqual(ago(10));
    expect(await db.select().from(siteVisit).where(eq(siteVisit.siteId, siteId))).toMatchObject([{ seenAt: ago(10), prevAt: ago(50) }]);
  });

  it("says at most five lines, what needs a person first, and nothing twice", async () => {
    const [{ siteId, pageId }, userId] = [await measured(), await newMember()];
    await markVisit(siteId, userId, ago(10));
    expect(await sinceOf(siteId, userId, DEPS, NOW)).toEqual({ since: ago(10), lines: [] });
    // Before the visit.
    await change(siteId, pageId, 11);
    await change(siteId, pageId, 11, { markedAt: NOW });
    await change(siteId, pageId, 6);
    await change(siteId, pageId, 5);
    await change(siteId, pageId, 4, { markedAt: NOW });
    await change(siteId, pageId, 3, { field: "date" });
    await db.insert(run).values({ siteId, kind: "cycle", status: "done", createdAt: ago(8), finishedAt: ago(7) });
    const { lines } = await sinceOf(siteId, userId, DEPS, NOW);
    expect(lines).toEqual([
      { kind: "needs_you", count: 2, at: ago(5), href: `/sites/${siteId}/changes` },
      { kind: "measurement", count: 1, at: ago(7), href: `/sites/${siteId}/ai` },
      { kind: "change", count: 2, at: ago(3), href: `/sites/${siteId}/changes?view=all` },
    ]);
    expect(lines.length).toBeLessThanOrEqual(5);
  });

  it("names an outage that is over and a measurement that failed, and leads to the report of point zero only", async () => {
    const [{ siteId }, userId] = [await measured(), await newMember()];
    await markVisit(siteId, userId, ago(10));
    await db.insert(siteOutage).values([
      { siteId, agent: "browser", since: ago(9), confirmedAt: ago(8.9), until: ago(3) },
      // One failed visit, one from here alone, and one before the visit.
      { siteId, agent: "browser", since: ago(2), until: ago(1.9) },
      { siteId, agent: "browser", since: ago(1.8), confirmedAt: ago(1.7), until: ago(1.6), second: "no_block_seen" },
      { siteId, agent: "browser", since: ago(20), confirmedAt: ago(19.9), until: ago(19) },
    ]);
    await db.insert(run).values({ siteId, kind: "cycle", status: "failed", createdAt: ago(8), finishedAt: ago(7) });
    expect((await sinceOf(siteId, userId, DEPS, NOW)).lines).toEqual([
      { kind: "outage", count: 1, from: ago(9), at: ago(3), href: `/sites/${siteId}/changes` },
      { kind: "failed", count: 1, at: ago(7), href: `/sites/${siteId}/cost` },
    ]);
    const [zero] = await db.update(run).set({ finishedAt: ago(1) }).where(eq(run.kind, "point_zero")).returning();
    expect((await sinceOf(siteId, userId, DEPS, NOW)).lines.at(-1)).toMatchObject({ kind: "measurement", href: `/sites/${siteId}/runs/${zero.id}` });
  });
});
