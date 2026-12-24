import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { fact, run, runScore, runStep, site, task } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { decide } from "./decide";
import { resultOf, taskOf } from "./read";
import type { StagePoints } from "./rubric";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const stages = (points: (0 | 1 | 2 | 3)[] = [2, 2, 2, 2, 2]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as 1, points: one, verdict: one ? "partial" : "gap", decided: [], missing: [], unread: [] }));
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
async function measured(siteId: string, hours: number, status: "done" | "running" = "done") {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "trial", status, createdAt: ago(hours) }).returning({ id: run.id });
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
    await score(id, await measured(id, 1), 40);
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

  it("holds back stages 4 and 5 while the website is not found or not read", async () => {
    const { id } = await newSite("example.com");
    await score(id, await measured(id, 1), 20, 1, [2, 2, 0, 1, 1]);
    await work(id, 2, { stage: 4 });
    expect((await resultOf(id)).work).toMatchObject({ isShut: true, now: [], waiting: { length: 2 } });
  });

  it("during a run gives a stage its word only when its checks are done, and keeps the work of the last one", async () => {
    const { id } = await newSite("example.com");
    await score(id, await measured(id, 5), 40);
    await work(id, 1);
    const live = await measured(id, 0, "running");
    await db.insert(runStep).values({ runId: live, position: 1, key: "judge_access", status: "running" });
    const now = await resultOf(id);
    expect(now.live).toHaveLength(5);
    expect(now.live!.every(({ verdict, points }) => verdict === null && points === null)).toBe(true);
    expect(now.work!.now).toHaveLength(1);
    await db.update(runStep).set({ status: "done" });
    expect((await resultOf(id)).live).toHaveLength(5);
  });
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
    expect(first).toMatchObject({ decisions: [{ kind: "accepted", who: "Ola", by }], facts: [{ value: "250 zł" }] });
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
