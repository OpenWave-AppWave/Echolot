import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { addDays } from "@/lib/days";
import type { Compared, FigureMoved, RoundDeps } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { answer, botHit, logDay, page, pageInspection, question, questionSet, run, site, siteChange, siteOutage, siteSource, siteVisit } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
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
    expect(await alertsOf(siteId, DEPS, NOW)).toMatchObject([{ code: "out_of_index", since: new Date(`${day(2)}T00:00:00Z`), raisedAt: new Date(`${day(0)}T00:00:00Z`), values: { page: "/oferta" }, href: `/sites/${siteId}/traffic?part=google` }]);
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

describe("[F9.1] an alert about the answers", () => {
  /** Point zero and repeated measurements with answers, one a week, the last a day ago. */
  async function repeated(cycles: number) {
    const { siteId } = await measured();
    const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
    const [{ id: questionId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Kogo polecasz?")).returning();
    const more = Array.from({ length: cycles }, (_, i) => ago((1 + 7 * (cycles - 1 - i)) * DAY));
    const runs = [...(await db.select().from(run)), ...(cycles ? await db.insert(run).values(more.map((at) => ({ siteId, kind: "cycle" as const, status: "done" as const, createdAt: at, finishedAt: new Date(at.getTime() + 3_600_000) }))).returning() : [])];
    await db.insert(answer).values(runs.map(({ id }) => ({ siteId, runId: id, questionId, platform: "chatgpt" as const, origin: "app" as const, repetition: 1, attempt: 1, state: "valid" as const, basis: "searched" as const, text: "Polecam.", language: "pl", answeredAt: NOW })));
    return { siteId, ids: runs.map(({ id }) => id) };
  }
  const presence = (hits: number, side: FigureMoved["side"], more: Partial<FigureMoved> = {}): FigureMoved => ({ metric: "buying_presence", basis: "searched", then: { hits: 20, of: 40 }, now: { hits, of: 40 }, noise: 0.05, side, ...more });
  const wrong = (key: string, known: string | null = null, pairs = ["a"]) => ({ pairs, key, answerId: "a1", platform: "chatgpt", question: "?", quote: "199 zł", value: "199 zł", known, at: NOW });
  /** By "base>run", as the numbers of the measurements. */
  const depsOf = (ids: string[], pairs: Record<string, { state?: Compared["state"]; gone?: string[]; figures?: FigureMoved[]; wrong?: ReturnType<typeof wrong>[] }>): Pick<RoundDeps, "compare"> => ({
    compare: async (_, base, id) => ({ state: "ok", gone: [], figures: [], wrong: [], ...pairs[`${ids.indexOf(base)}>${ids.indexOf(id)}`] }) as unknown as Compared,
  });

  it("is raised once for a drop beyond noise, stands since the measurement that found it first, and goes with it", async () => {
    const { siteId, ids } = await repeated(3);
    const drop = { figures: [presence(8, "worse"), presence(0, "worse", { basis: "memory" }), presence(0, "worse", { metric: "own_cited" })] };
    expect(await alertsOf(siteId, depsOf(ids, { "0>2": drop, "0>3": drop }), NOW)).toEqual([
      { code: "presence_down", since: ago(8 * DAY), raisedAt: ago(8 * DAY - 1), measuredAt: ago(DAY), values: { metric: "buying_presence", hits: 8, of: 40, thenHits: 20, thenOf: 40, key: "buying_presence" }, href: `/sites/${siteId}/ai` },
    ]);
    expect(await alertsOf(siteId, depsOf(ids, { "0>2": drop }), NOW)).toEqual([]);
  });

  it("follows the number of points of the site, and says nothing of a drop within the noise", async () => {
    const { siteId, ids } = await repeated(1);
    const alerts = async (figure: FigureMoved) => (await alertsOf(siteId, depsOf(ids, { "0>1": { figures: [figure] } }), NOW)).length;
    expect(await alerts(presence(12, "worse"))).toBe(1);
    expect(await alerts(presence(13, "worse"))).toBe(0);
    expect(await alerts(presence(8, "same"))).toBe(0);
    expect(await alerts(presence(8, null))).toBe(0);
    await db.update(site).set({ alertDropPoints: 10 });
    expect(await alerts(presence(13, "worse"))).toBe(1);
  });

  it("names each wrong fact once, new against point zero or the measurement before, with a way to the answer", async () => {
    const { siteId, ids } = await repeated(2);
    const alerts = await alertsOf(siteId, depsOf(ids, { "0>1": { wrong: [wrong("old")] }, "0>2": { wrong: [wrong("old", "249 zł")] }, "1>2": { wrong: [wrong("back")] } }), NOW);
    expect(alerts).toEqual([
      { code: "wrong_fact", since: ago(8 * DAY), raisedAt: ago(8 * DAY - 1), measuredAt: ago(DAY), values: { platform: "chatgpt", value: "199 zł", known: "249 zł", key: "old" }, href: `/sites/${siteId}/ai/answers?answer=a1` },
      { code: "wrong_fact", since: ago(DAY), raisedAt: ago(DAY - 1), measuredAt: ago(DAY), values: { platform: "chatgpt", value: "199 zł", known: "", key: "back" }, href: `/sites/${siteId}/ai/answers?answer=a1` },
    ]);
  });

  it("[U.1] stays while the newer measurement was not read or cannot be compared, with the day of the one it speaks of", async () => {
    const { siteId, ids } = await repeated(3);
    const found = { figures: [presence(8, "worse")], wrong: [wrong("old")] };
    const told = [{ code: "presence_down", since: ago(15 * DAY), measuredAt: ago(8 * DAY) }, { code: "wrong_fact", since: ago(15 * DAY), measuredAt: ago(8 * DAY) }];
    for (const state of ["unread", "reading_differs", "nothing_shared"] as const) expect(await alertsOf(siteId, depsOf(ids, { "0>1": found, "0>2": found, "0>3": { state } }), NOW)).toMatchObject(told);
    // Nobody knows either what was so in between.
    expect(await alertsOf(siteId, depsOf(ids, { "0>1": found, "0>2": { state: "unread" }, "0>3": found }), NOW)).toMatchObject([{ since: ago(15 * DAY), measuredAt: ago(DAY) }, { since: ago(15 * DAY), measuredAt: ago(DAY) }]);
  });

  it("[U.1] about a wrong fact closes only when its question was answered again without it", async () => {
    const { siteId, ids } = await repeated(3);
    const alerts = async (second: string[], third: string[]) => (await alertsOf(siteId, depsOf(ids, { "0>1": { figures: [presence(8, "worse")], wrong: [wrong("old", null, ["a", "b"])] }, "0>2": { gone: second }, "0>3": { gone: third } }), NOW)).map(({ code, since }) => [code, since]);
    // The figure was counted again, so its drop is over.
    expect(await alerts(["b"], ["b", "c"])).toEqual([["wrong_fact", ago(15 * DAY)]]);
    expect(await alerts([], ["b"])).toEqual([]);
    expect(await alerts(["b"], ["c"])).toEqual([]);
  });

  it("is not raised at point zero nor by measurements that cannot be compared", async () => {
    const zero = await repeated(0);
    expect(await alertsOf(zero.siteId, { compare: async () => { throw new Error("nothing to compare"); } }, NOW)).toEqual([]);
    await db.delete(site);
    const { siteId } = await repeated(2);
    expect(await alertsOf(siteId, DEPS, NOW)).toEqual([]);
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
    const [{ id: cycle }] = await db.insert(run).values({ siteId, kind: "cycle", status: "done", createdAt: ago(8), finishedAt: ago(7) }).returning();
    const { lines } = await sinceOf(siteId, userId, DEPS, NOW);
    expect(lines).toEqual([
      { kind: "needs_you", count: 2, at: ago(5), href: `/sites/${siteId}/changes` },
      { kind: "measurement", count: 1, at: ago(7), href: `/sites/${siteId}/runs/${cycle}` },
      { kind: "change", count: 2, at: ago(3), href: `/sites/${siteId}/changes?view=all` },
    ]);
    expect(lines.length).toBeLessThanOrEqual(5);
  });

  it("names an outage that is over and a measurement that failed, and leads to a report where there is one", async () => {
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
    await db.insert(run).values({ siteId, kind: "trial", status: "done", createdAt: ago(0.6), finishedAt: ago(0.5) });
    expect((await sinceOf(siteId, userId, DEPS, NOW)).lines.at(-1)).toMatchObject({ kind: "measurement", count: 2, href: `/sites/${siteId}/ai` });
  });
});
