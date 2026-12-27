import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { answer, fact, googleSource, question, questionSet, run, runScore, runStep, site, task, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { decide } from "./decide";
import { doNowIds, mapOf, pointZeroOf, readSources, resultOf, scoredRun, taskOf, tasksOn } from "./read";
import type { StagePoints } from "./rubric";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const stages = (points: (0 | 1 | 2 | 3)[] = [2, 2, 2, 2, 2]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as 1, points: one, verdict: one ? "partial" : "gap", decided: [], missing: [], unread: [] }));
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
async function measured(siteId: string, hours: number, kind: "trial" | "point_zero" | "cycle" = "trial", status: "done" | "running" = "done") {
  const [{ id }] = await db.insert(run).values({ siteId, kind, status, createdAt: ago(hours) }).returning({ id: run.id });
  return id;
}
const score = (siteId: string, runId: string, value: number, version = 1, points?: (0 | 1 | 2 | 3)[]) => db.insert(runScore).values({ siteId, runId, version, rulesVersion: version, score: value, bottleneck: 1, stages: stages(points), gate: ["facts"], inputs: { citedOn: 0 } });
const work = (siteId: string, count: number, more: Partial<typeof task.$inferInsert> = {}) =>
  db.insert(task).values(Array.from({ length: count }, (_, i) => ({ siteId, matter: "title", place: `/${more.stage ?? 3}-${i}`, stage: 3, strength: "strong" as const, impact: 3, effort: "s" as const, owner: "us" as const, area: "content" as const, phase: "F5", isGuess: false, reasons: [{ code: "title", stage: 3, details: {}, evidence: "confirmed", tool: "read_website", measuredAt: ago(1).toISOString(), rawResponseId: null }], ...more }))).returning({ id: task.id });

describe("[E.1] [E.9] the first screen", () => {
  it("has nothing to show before the first measurement", async () => {
    const { id } = await newSite("example.com");
    expect(await resultOf(id)).toMatchObject({ live: null, uncounted: null, scored: null, work: null });
  });

  it("shows the newest version of the newest run, and says when a newer one is not counted yet", async () => {
    const { id } = await newSite("example.com");
    const [old, last] = [await measured(id, 5), await measured(id, 3)];
    await score(id, last, 40);
    await score(id, last, 44, 2);
    await score(id, old, 90, 7);
    expect(await resultOf(id)).toMatchObject({ uncounted: null, scored: { score: 44, gate: ["facts"] } });
    await measured(id, 1);
    expect((await resultOf(id)).uncounted).toBeInstanceOf(Date);
  });

  it("shows three things to do and never a fourth, also when one is dismissed", async () => {
    const { id } = await newSite("example.com");
    const by = await newMember();
    await score(id, await measured(id, 1, "point_zero"), 40);
    const all = await work(id, 5);
    expect((await resultOf(id)).work).toMatchObject({ now: { length: 3 }, rest: { length: 2 } });
    const [first] = (await resultOf(id)).work!.now;
    await decide(id, by, { what: "dismissed", reason: "an archive", taskId: first.id, seen: null });
    const after = (await resultOf(id)).work!;
    expect([after.now.length, after.rest.length]).toEqual([3, 1]);
    expect(after.now.map((one) => one.id)).not.toContain(first.id);
    // What a measurement no longer sees is out of it too.
    await db.update(task).set({ goneAt: new Date() }).where(eq(task.id, all.find((one) => one.id !== first.id)!.id));
    expect((await resultOf(id)).work).toMatchObject({ now: { length: 3 }, rest: { length: 0 } });
  });

  it("fills the places when all three are done the same day, and says nothing to do when the queue is empty", async () => {
    const { id } = await newSite("example.com");
    await score(id, await measured(id, 1, "point_zero"), 40);
    await work(id, 5);
    const done = async () => {
      const { now } = (await resultOf(id)).work!;
      for (const one of now) await db.update(task).set({ state: "done", doneHow: "seen", doneAt: new Date() }).where(eq(task.id, one.id));
      return now.map((one) => one.id);
    };
    const first = await done();
    const next = (await resultOf(id)).work!;
    expect([next.now.length, next.rest.length]).toEqual([2, 0]);
    expect(next.now.map((one) => one.id).filter((one) => first.includes(one))).toEqual([]);
    await done();
    expect((await resultOf(id)).work).toMatchObject({ now: [], rest: [], waiting: [] });
  });

  it("holds back stages 4 and 5 while the website is not found or not read", async () => {
    const { id } = await newSite("example.com");
    await score(id, await measured(id, 1, "point_zero"), 20, 1, [2, 2, 0, 1, 1]);
    await work(id, 2, { stage: 4 });
    expect((await resultOf(id)).work).toMatchObject({ isShut: true, now: [], waiting: { length: 2 } });
  });

  it("during a run gives a stage its word only when its checks are done, and keeps the work of the last one", async () => {
    const { id } = await newSite("example.com");
    await score(id, await measured(id, 5, "point_zero"), 40);
    await work(id, 1);
    const live = await measured(id, 0, "trial", "running");
    await db.insert(runStep).values({ runId: live, position: 1, key: "judge_access", status: "running" });
    const now = await resultOf(id);
    expect(now.live).toHaveLength(5);
    expect(now.live!.every(({ verdict, points }) => verdict === null && points === null)).toBe(true);
    expect(now.work!.now).toHaveLength(1);
    await db.update(runStep).set({ status: "done" });
    expect((await resultOf(id)).live).toHaveLength(5);
  });
});

it("[E.3] a trial has its score and its stages and advises nothing; point zero does", async () => {
  const { id } = await newSite("example.com");
  await work(id, 1);
  await score(id, await measured(id, 5), 40);
  expect(await resultOf(id)).toMatchObject({ scored: { score: 40, stages: { length: 5 } }, work: null });
  expect(await tasksOn(id, () => true)).toBeNull();
  await score(id, await measured(id, 1, "point_zero"), 50);
  expect(await resultOf(id)).toMatchObject({ scored: { score: 50 }, work: { now: { length: 1 } } });
  expect((await tasksOn(id, () => true))!.tasks).toHaveLength(1);
});

it("[W8c] a later run changes neither the score nor the question map of point zero, and another site has none of them", async () => {
  const { id } = await newSite("example.com", { confirmedAt: new Date(), confirmedBy: await newMember() });
  const { id: other } = await newSite("example.pl");
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  const [{ topicId, id: questionId }] = await db.insert(question).values(await asked(id, set.id, 1, "Kto?")).returning();
  const [zero, trial] = [await measured(id, 5, "point_zero"), await measured(id, 3)];
  const store = async (runId: string, value: number) => {
    await db.update(run).set({ questionSetId: set.id }).where(eq(run.id, runId));
    await score(id, runId, value);
    await db.insert(topicAnswer).values({ runId, topicId, state: "no", missing: `${value}`, model: "example/reader", promptVersion: 1 });
    await db.insert(answer).values({ siteId: id, runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: `Tekst ${value}`, language: "pl", answeredAt: new Date() });
  };
  await store(zero, 40);
  const report = async () => [await scoredRun(id, zero), await mapOf(id, zero)];
  const before = await report();
  await store(trial, 90);
  expect((await scoredRun(id))!.score).toBe(90);
  // Never counted by older rules, so nothing says it was counted again.
  expect((await scoredRun(id))!.recounted).toBeNull();
  expect((await mapOf(id))!.answered.get(topicId)!.missing).toBe("90");
  expect(await report()).toEqual(before);
  expect(before).toMatchObject([{ score: 40, kind: "point_zero" }, { held: { id: zero }, measured: { id: zero } }]);
  expect(await scoredRun(other, zero)).toBeNull();
  expect(await mapOf(other, zero)).toMatchObject({ held: null, measured: null });
});

it("[E.3] the question map speaks of a newer cycle once it has ended", async () => {
  const { id } = await newSite("example.com", { confirmedAt: new Date(), confirmedBy: await newMember() });
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values(await asked(id, set.id, 1, "Kto?")).returning();
  const [zero, cycle] = [await measured(id, 5, "point_zero"), await measured(id, 1, "cycle")];
  await db.update(run).set({ questionSetId: set.id });
  await db.insert(answer).values([zero, cycle].map((runId) => ({ siteId: id, runId, questionId, platform: "chatgpt" as const, origin: "app" as const, repetition: 1, attempt: 1, state: "valid" as const, basis: "searched" as const, text: "Tekst", language: "pl", answeredAt: new Date() })));
  expect((await mapOf(id))!.measured).toMatchObject({ id: cycle });
  await db.update(run).set({ status: "running" }).where(eq(run.id, cycle));
  expect((await mapOf(id))!.measured).toMatchObject({ id: zero });
});

it("[F9.G] after a cycle the work rests on that cycle: at most three things to do, each with its phase", async () => {
  const { id } = await newSite("example.com");
  const zero = await measured(id, 48, "point_zero");
  // Stages 4 and 5 wait while the website is not read; the cycle opens them.
  await score(id, zero, 20, 1, [2, 2, 0, 1, 1]);
  await work(id, 4, { stage: 4, phase: "F4" });
  await work(id, 1, { phase: "F8" });
  const before = await resultOf(id);
  expect(before).toMatchObject({ scored: { score: 20 }, work: { isShut: true, now: { length: 1 }, waiting: { length: 4 } } });
  const cycle = await measured(id, 1, "cycle", "running");
  // While it runs, nothing is taken away.
  expect(await resultOf(id)).toEqual(before);
  await score(id, cycle, 70, 1, [2, 2, 2, 1, 1]);
  // Nor by one that broke off, though it was counted already.
  await db.update(run).set({ status: "failed" }).where(eq(run.id, cycle));
  expect(await resultOf(id)).toEqual(before);
  await db.update(run).set({ status: "done" }).where(eq(run.id, cycle));
  const { scored, live, uncounted, work: after } = await resultOf(id);
  expect([scored!.score, scored!.kind, live, uncounted]).toEqual([70, "cycle", null, null]);
  expect(after).toMatchObject({ isShut: false, now: { length: 3 }, rest: { length: 2 }, waiting: [] });
  expect(after!.now.every(({ phase }) => ["F4", "F8"].includes(phase))).toBe(true);
  expect(await doNowIds(id)).toEqual(after!.now.map((one) => one.id));
  expect((await tasksOn(id, () => true))!.at).toEqual((await db.select().from(run).where(eq(run.id, cycle)))[0].createdAt);
  // Only who asks for a cycle gets one where a point zero is meant.
  expect([await pointZeroOf(id, cycle), (await pointZeroOf(id, cycle, ["point_zero", "cycle"]))?.kind, (await pointZeroOf(id, zero))?.kind]).toEqual([null, "cycle", "point_zero"]);
});

describe("[E.4] the page of a task", () => {
  it("has its decisions, the newest first, and only confirmed facts that still hold", async () => {
    const { id } = await newSite("example.com");
    const by = await newMember();
    const [{ id: taskId }] = await work(id, 1);
    const price = { siteId: id, type: "price" as const, subject: "Naprawa", source: "owner" as const, reference: "a call", sourceDate: "2026-12-01" };
    await db.insert(fact).values([{ ...price, value: "250 zł", confirmedAt: new Date(), confirmedBy: by }, { ...price, value: "200 zł", confirmedAt: new Date(), confirmedBy: by, until: new Date() }]);
    await decide(id, by, { what: "accepted", taskId, seen: null });
    const first = (await taskOf(id, taskId))!;
    expect(first).toMatchObject({ decisions: [{ kind: "accepted", who: "Ola", by }], facts: [{ id: expect.any(String), value: "250 zł", page: null }], property: null });
    await decide(id, by, { what: "dismissed", reason: "an archive", taskId, seen: first.decisions[0].id });
    expect((await taskOf(id, taskId))!.decisions).toMatchObject([{ kind: "dismissed", reason: "an archive" }, { kind: "accepted" }]);
  });

  it("is not there for another site or an unknown task", async () => {
    const [{ id }, { id: other }] = [await newSite("example.com"), await newSite("example.pl")];
    const [{ id: taskId }] = await work(id, 1);
    expect(await taskOf(other, taskId)).toBeNull();
    expect(await taskOf(id, crypto.randomUUID())).toBeNull();
  });
});

it("a Google source counts as read for a run only when its data reach the day before it, by the property's days", async () => {
  const { id } = await newSite("read.example");
  const by = await newMember();
  const row = { siteId: id, property: "p", dataProperty: "p", timeZone: "Europe/Warsaw", confirmedAt: new Date(), confirmedBy: by };
  await db.insert(googleSource).values([{ ...row, kind: "gsc", dataUntil: "2026-12-27" }, { ...row, kind: "ga4", dataUntil: "2026-12-26" }]);
  // 23:30 on the 27th in UTC is already the 28th in Warsaw.
  expect(await readSources(id, new Date("2026-12-27T23:30:00Z"))).toEqual(["gsc"]);
  await db.update(googleSource).set({ property: "other" }).where(eq(googleSource.siteId, id));
  expect(await readSources(id, new Date("2026-12-27T23:30:00Z"))).toEqual([]);
});
