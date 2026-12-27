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
    await db.insert(questionSet).values({ ...approved, version: 2 });
    await db.insert(runPlan).values({ siteId, kind: "cycle", startsAt });
    await startDuePlans(boss, startsAt);
    return { siteId, first: first.id, cycles: () => db.select().from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "cycle"))) };
  }
  it("asks the questions of point zero, whatever was approved since, and one that failed can be started again", async () => {
    const { siteId, first, cycles } = await planned({ measureSince: new Date() });
    const [cycle] = await cycles();
    expect(cycle.questionSetId).toBe(first);
    await db.update(run).set({ status: "failed" }).where(eq(run.id, cycle.id));
    expect(await runAgain(boss, siteId, cycle.id)).toMatchObject({ ok: true });
    expect((await cycles()).map(({ questionSetId }) => questionSetId)).toEqual([first, first]);
  });
  it("[F9.r] does not start, and is not announced, where the rhythm is off or paid readings are stopped", async () => {
    for (const values of [{}, { measureSince: new Date(), autoPausedAt: new Date() }]) {
      const { siteId, cycles } = await planned(values);
      expect(await cycles()).toEqual([]);
      expect((await siteFlows([siteId]))[0].rows.filter(({ kind }) => kind === "plan")).toEqual([]);
    }
  });
});
