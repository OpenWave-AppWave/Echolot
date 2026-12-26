import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, modelCheck, session, user } from "@/platform/db/schema";
import { FAKE_KEY, SMALL, startFakeModels } from "@/test/openrouter/server";
import { newMember } from "@/test/sites";
import { MODEL_CHECK } from "../analysis/model-check";
import { startModelCheckAction } from "./model-check";

const now = vi.hoisted(() => ({ session: { user: { id: "" }, session: { id: "" } }, queue: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireAdmin: async () => now.session, signedIn: ({ user: { id }, session: { id: sessionId } }: typeof now.session) => ({ id, sessionId }) }));
vi.mock("@/platform/runs/queue", () => ({ queue: async () => now.queue }));

const fake = await startFakeModels();
vi.stubEnv("OPENROUTER_TEST_URL", fake.url);
let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
});
beforeEach(async () => {
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  await db.delete(modelCheck);
  await db.delete(appSetting);
  const [id, sessionId] = [await newMember(), randomUUID()];
  await db.update(user).set({ role: "admin" }).where(eq(user.id, id));
  await db.insert(session).values({ id: sessionId, token: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  Object.assign(now, { session: { user: { id }, session: { id: sessionId } }, queue: boss });
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.delete(modelCheck);
  await fake.close();
  await db.$client.end();
});

it("[L.3] a check is stored with its job, once, and nothing is asked before the worker takes it", async () => {
  expect(await startModelCheckAction(SMALL.id)).toEqual({ ok: false, error: "queue_unavailable" });
  await boss.createQueue(MODEL_CHECK);
  expect(await startModelCheckAction(SMALL.id)).toEqual({ ok: true });
  expect(await startModelCheckAction(SMALL.id)).toEqual({ ok: false, error: "check_under_way" });
  const checks = await db.select().from(modelCheck);
  expect(checks).toMatchObject([{ model: SMALL.id, canonical: SMALL.canonical, state: "running", startedBy: now.session.user.id }]);
  expect((await boss.fetch(MODEL_CHECK, { batchSize: 5 })).map(({ data }) => data)).toEqual([{ id: checks[0].id }]);
  expect(fake.asked).toEqual([]);
});

it("[L.3] nothing starts without a key, for a model that is not on the list, by somebody who is no admin any more, or too often", async () => {
  const refused = { ok: false, error: "check_not_started" };
  expect(await startModelCheckAction("example/keeps-data")).toEqual(refused);
  vi.stubEnv("OPENROUTER_API_KEY", "");
  expect(await startModelCheckAction(SMALL.id)).toEqual(refused);
  vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
  await db.update(user).set({ role: "member" }).where(eq(user.id, now.session.user.id));
  expect(await startModelCheckAction(SMALL.id)).toEqual({ ok: false, error: "unauthorized" });
  for (let i = 0; i < 2; i++) await startModelCheckAction(SMALL.id);
  expect(await startModelCheckAction(SMALL.id)).toEqual({ ok: false, error: "too_many_attempts" });
  expect(await db.$count(modelCheck)).toBe(0);
});
