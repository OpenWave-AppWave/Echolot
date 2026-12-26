import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { answer, appSetting, question, questionSet, run, runStep, site } from "@/platform/db/schema";
import { runAgain } from "@/platform/runs/start-run";
import { asked, newMember, newSite } from "@/test/sites";
import { readAnswersAction, readZeroAction } from "./answers";

const now = vi.hoisted(() => ({ member: "", queue: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: now.member, role: "member" } }) }));
vi.mock("@/platform/runs/queue", () => ({ queue: async () => now.queue }));

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue("run-analysis");
});
beforeEach(async () => {
  await db.delete(site);
  Object.assign(now, { member: await newMember(), queue: boss });
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.delete(site);
  await db.delete(appSetting).where(eq(appSetting.name, "openrouter"));
  await db.$client.end();
});

it("[U.5] a member cannot read the rest of a measurement that stands at its limit in another run", async () => {
  const { id: siteId } = await newSite("example.com");
  const [ended] = await db.insert(run).values([{ siteId, kind: "analysis", status: "partial", createdAt: new Date("2026-12-01") }, { siteId, kind: "trial", status: "done", createdAt: new Date("2026-11-30") }]).returning();
  const [zero] = await db.insert(run).values({ siteId, kind: "point_zero", status: "waiting", readingLimit: "1" }).returning();
  await db.insert(runStep).values({ runId: zero.id, position: 0, key: "read_answers", provider: "openrouter", status: "waiting", errorCode: "reading_limit", done: 120, total: 309 });
  const refused = { ok: false, error: "measurement_under_way" };
  for (const status of ["waiting", "queued", "running"] as const) {
    await db.update(run).set({ status }).where(eq(run.id, zero.id));
    expect(await readAnswersAction(siteId)).toEqual(refused);
    expect(await runAgain(boss, siteId, ended.id)).toEqual(refused);
  }
  expect(await db.$count(run, eq(run.siteId, siteId))).toBe(3);

  await db.update(run).set({ status: "partial" }).where(eq(run.id, zero.id));
  expect(await readAnswersAction(siteId)).toEqual({ ok: true });
});

it("[L.2] while point zero waits for the current model a member can read only point zero again, and only then", async () => {
  const { id: siteId } = await newSite("example.com", { confirmedAt: new Date() });
  const [{ id: questionSetId }] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values(await asked(siteId, questionSetId, 1, "Pytanie?")).returning();
  const [zero] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId }).returning();
  expect(await readZeroAction(siteId)).toEqual({ ok: false, error: "run_changed" });
  const value = JSON.stringify({ sealed: null, reading: { id: "example/reader", canonical: "example/reader", reasoning: false, expires: null }, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
  await db.insert(answer).values({ siteId, runId: zero.id, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Odpowiedź.", language: "pl", answeredAt: new Date() });
  expect(await readAnswersAction(siteId)).toEqual({ ok: false, error: "zero_reading_due" });
  expect(await readZeroAction(siteId)).toEqual({ ok: true });
  expect(await db.select({ parameters: run.parameters }).from(run).where(eq(run.kind, "analysis"))).toEqual([{ parameters: { zero: { model: "example/reader", canonical: "example/reader", promptVersion: 2 } } }]);
  expect(await readZeroAction(siteId)).toEqual({ ok: false, error: "run_under_way" });
});
