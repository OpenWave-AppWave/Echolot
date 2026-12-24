import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { page, run, site, siteProbe } from "@/platform/db/schema";
import { queueOf } from "@/platform/runs/steps";
import { newSite } from "@/test/sites";
import { startLook } from "./look";

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue(queueOf("drift"));
});
beforeEach(() => db.delete(site));
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.$client.end();
});

async function known(values: Parameters<typeof newSite>[1] = { confirmedAt: new Date() }, studied = true) {
  const { id: siteId } = await newSite("wzor.example", values);
  const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/", kind: "home", studied }).returning();
  return { siteId, pageId };
}
const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const end = (siteId: string) => db.update(run).set({ status: "done" }).where(eq(run.siteId, siteId));

it("[S.8] five people who come in together start one look, and the next starts after five minutes", async () => {
  const { siteId } = await known();
  const started = await Promise.all(Array.from({ length: 5 }, () => startLook(boss, siteId)));
  expect(started.filter(({ ok }) => ok)).toHaveLength(1);
  expect(started.filter((one) => !one.ok && one.error === "run_not_needed")).toHaveLength(4);
  await end(siteId);
  expect(await startLook(boss, siteId, later(4))).toEqual({ ok: false, error: "run_not_needed" });
  expect((await startLook(boss, siteId, later(6))).ok).toBe(true);
});

it("[S.8] a measurement that read the website a moment ago is a look as well", async () => {
  const { siteId, pageId } = await known();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", status: "running" }).returning();
  await db.insert(siteProbe).values({ siteId, runId, pageId, kind: "page", address: "/", statusCode: 200, facts: {}, at: new Date() });
  expect(await startLook(boss, siteId)).toEqual({ ok: false, error: "run_not_needed" });
  expect((await startLook(boss, siteId, later(6))).ok).toBe(true);
});

it("a site nobody confirmed and one without pages are left alone", async () => {
  expect((await startLook(boss, (await known({ confirmedAt: null })).siteId)).ok).toBe(false);
  await db.delete(site);
  expect((await startLook(boss, (await known({ confirmedAt: new Date() }, false)).siteId)).ok).toBe(false);
  expect(await db.$count(run)).toBe(0);
});
