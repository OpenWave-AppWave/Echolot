import { and, eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { questionSet, run, runPlan, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { siteFlows } from "./flow-data";
import { runAgain, startDuePlans } from "./start-run";
import { queueOf } from "./steps";

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue(queueOf("cycle"));
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.$client.end();
});

let sites = 0;
describe("[W3.7] a planned cycle", () => {
  const startsAt = new Date("2026-12-28T06:00:00Z");
  async function planned(values: Partial<typeof site.$inferInsert>) {
    const { id: siteId } = await newSite(`planned-${++sites}.example`, values);
    const approved = { siteId, approvedAt: new Date(), approvedBy: await newMember() };
    const [first] = await db.insert(questionSet).values({ ...approved, version: 1 }).returning();
    await db.insert(run).values({ siteId, kind: "point_zero", status: "partial", questionSetId: first.id });
    const [newest] = await db.insert(questionSet).values({ ...approved, version: 2 }).returning();
    await db.insert(questionSet).values({ siteId, version: 3 });
    await db.insert(runPlan).values({ siteId, kind: "cycle", startsAt });
    await startDuePlans(boss, startsAt);
    return { siteId, newest: newest.id, cycles: () => db.select().from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "cycle"))) };
  }
  it("[F9.1] asks the questions that were approved last, not a draft, and one that failed is started again with the same", async () => {
    const { siteId, newest, cycles } = await planned({ measureSince: new Date() });
    const [cycle] = await cycles();
    expect(cycle.questionSetId).toBe(newest);
    await db.update(run).set({ status: "failed" }).where(eq(run.id, cycle.id));
    expect(await runAgain(boss, siteId, cycle.id)).toMatchObject({ ok: true });
    expect((await cycles()).map(({ questionSetId }) => questionSetId)).toEqual([newest, newest]);
  });
  it("[F9.r] is not started again by a member once it was repeated, where the rhythm is off or paid readings are stopped", async () => {
    const { siteId, cycles } = await planned({ measureSince: new Date() });
    const [{ id }] = await cycles();
    const end = (runId: string) => db.update(run).set({ status: "partial" }).where(eq(run.id, runId));
    const set = (values: Partial<typeof site.$inferInsert>) => db.update(site).set(values).where(eq(site.id, siteId));
    await end(id);
    await set({ measureSince: null });
    expect(await runAgain(boss, siteId, id)).toEqual({ ok: false, error: "repeating_off" });
    await set({ measureSince: new Date(), autoPausedAt: new Date() });
    expect(await runAgain(boss, siteId, id)).toEqual({ ok: false, error: "repeating_off" });
    await set({ autoPausedAt: null });
    const again = await runAgain(boss, siteId, id);
    if (!again.ok) throw new Error(again.error);
    await end(again.runId);
    expect(await runAgain(boss, siteId, id)).toEqual({ ok: false, error: "run_changed" });
    expect(await cycles()).toHaveLength(2);
  });
  it("[F9.r] does not start, and is not announced, where the rhythm is off or paid readings are stopped", async () => {
    for (const values of [{}, { measureSince: new Date(), autoPausedAt: new Date() }]) {
      const { siteId, cycles } = await planned(values);
      expect(await cycles()).toEqual([]);
      expect((await siteFlows([siteId]))[0].rows.filter(({ kind }) => kind === "plan")).toEqual([]);
    }
  });
});
