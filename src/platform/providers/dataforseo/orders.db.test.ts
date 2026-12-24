import { and, eq, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, providerCall, providerError, run, runEvent, runResult, runStep } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { resumeRuns, startRun } from "@/platform/runs/start-run";
import { queueOf, type StepDefinition } from "@/platform/runs/steps";
import { FAKE_LOGIN, type Fake, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";
import { DEAD_CALL_MS } from "./calls";
import { monthCosts } from "./costs";
import type { QueueQuestion } from "./endpoints";
import { collectOrders, correctCosts, queueStep } from "./orders";

const fake: Fake = await startFake();
let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  for (const kind of ["cycle", "trial"] as const) await boss.createQueue(queueOf(kind));
});
beforeEach(async () => {
  vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
  vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
  vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
  fake.control({ reset: true });
  await db.delete(providerError);
  await db.delete(appSetting);
  // Orders of earlier tests are not looked for in this one's fake.
  await db.execute(sql`update provider_call set state = 'lost', settled_at = now() where state in ('sending', 'ordered')`);
});
afterAll(async () => {
  await fake.close();
  await boss.stop({ graceful: false });
  await db.$client.end();
});

const FAST = { tries: 4, firstPauseMs: 1 };
const question = (i: number | string): QueueQuestion => ({ endpoint: "google_results", params: { keyword: `pytanie ${i}`, location_code: 2616, language_code: "pl", device: "mobile", depth: 10, load_async_ai_overview: false }, rhythm: "daily" });
const read: Record<string, string> = {};
const asking = (units: number): StepDefinition =>
  queueStep({
    key: "ask",
    questions: () => Object.fromEntries(Array.from({ length: units }, (_, i) => [`q${i}`, question(i)])),
    store: async (unit, first) => {
      read[unit] = (await first()).state;
      return async () => {};
    },
  });
let sites = 0;
async function queued(kind: "cycle" | "trial" = "cycle") {
  const { id: siteId } = await newSite(`orders-${++sites}.example`);
  const started = await startRun(boss, { siteId, kind });
  if (!started.ok) throw new Error(started.error);
  return { siteId, runId: started.runId };
}
const execute = (runId: string, step: StepDefinition, signal = new AbortController().signal) => executeRun(runId, { cycle: [step], trial: [step] }, signal, FAST);
const stateOf = async (runId: string) => {
  const [row] = await db.select({ status: run.status, resumeAt: run.resumeAt, step: runStep.status, done: runStep.done, total: runStep.total, error: runStep.errorCode }).from(run).leftJoin(runStep, eq(runStep.runId, run.id)).where(eq(run.id, runId));
  return row;
};
const calls = (siteId: string) => db.select().from(providerCall).where(eq(providerCall.siteId, siteId));
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const inHours = (hours: number) => inMinutes(hours * 60);
const ordersSent = () => fake.log.filter(({ path }) => path.endsWith("/task_post"));

describe("a step that asks through the provider's queue", () => {
  it("orders all at once, holds no worker while it waits and shows only what was stored", async () => {
    const { siteId, runId } = await queued();
    fake.control({ hold: true });
    await execute(runId, asking(120));
    expect(ordersSent().map(({ tags }) => tags.length)).toEqual([100, 20]);
    expect(await stateOf(runId)).toMatchObject({ status: "running", step: "running", done: 0, total: 120, resumeAt: expect.any(Date) });
    await collectOrders();
    // Nothing ready: looking again orders nothing and stores nothing.
    await execute(runId, asking(120));
    expect(await stateOf(runId)).toMatchObject({ status: "running", done: 0 });
    expect(ordersSent()).toHaveLength(2);

    fake.control({});
    await collectOrders();
    await execute(runId, asking(120));
    expect(await stateOf(runId)).toMatchObject({ status: "done", step: "done", done: 120, resumeAt: null });
    expect((await calls(siteId)).map(({ state, cost }) => `${state} ${cost}`)).toEqual(Array(120).fill("done 0.0012"));
    expect(new Set(fake.sent).size).toBe(120);
  });

  it("[D.3] a second step with the same questions waits for the same orders", async () => {
    const { siteId, runId } = await queued();
    const other = await startRun(boss, { siteId, kind: "trial" });
    await execute(runId, asking(5));
    await execute(other.ok ? other.runId : "", asking(5));
    await collectOrders();
    await execute(runId, asking(5));
    await execute(other.ok ? other.runId : "", asking(5));
    expect(await stateOf(other.ok ? other.runId : "")).toMatchObject({ status: "done", done: 5 });
    expect(fake.sent).toHaveLength(5);
  });

  it("one question from a wrong place fails the step at the end, and the others keep their results", async () => {
    const { siteId, runId } = await queued();
    await execute(runId, asking(4));
    // Only the first that is fetched is changed.
    fake.control({ result: { location_code: 2840 }, once: true });
    await collectOrders();
    await execute(runId, asking(4));
    expect(await stateOf(runId)).toMatchObject({ status: "failed", step: "failed", done: 3, error: "wrong_place" });
    expect((await calls(siteId)).filter(({ state }) => state === "wrong_place")).toHaveLength(1);
  });

  it("[S.3] the balance ends in the middle: what is stored stays, the run waits, and goes on by itself after the pause", async () => {
    const { runId } = await queued();
    const two = queueStep({ key: "ask", questions: () => ({ a: question("a") }), store: async (_, first) => (await first(), async () => {}) });
    fake.control({ balance: 0 });
    await execute(runId, two);
    expect(await stateOf(runId)).toMatchObject({ status: "waiting", step: "waiting", error: "no_balance" });
    // The balance was read first, so not even one order was sent.
    expect(fake.sent).toEqual([]);
    await resumeRuns(boss);
    expect((await stateOf(runId)).status).toBe("waiting");

    fake.control({ balance: 5 });
    await db.delete(providerError);
    await Promise.all([resumeRuns(boss), resumeRuns(boss), resumeRuns(boss)]);
    expect((await stateOf(runId)).status).toBe("queued");
    const { rows } = await db.execute(sql`select id from pgboss.job where data->>'runId' = ${runId}`);
    expect(rows).toHaveLength(2);
    await execute(runId, two);
    await collectOrders();
    await execute(runId, two);
    expect(await stateOf(runId)).toMatchObject({ status: "done", done: 1 });
  });

  it("collects what is paid while the balance is empty", async () => {
    const { runId, siteId } = await queued();
    await execute(runId, asking(3));
    await db.insert(providerError).values({ provider: "dataforseo", code: "no_balance", pausedAt: new Date() });
    fake.control({ balance: 0 });
    await collectOrders();
    expect((await calls(siteId)).map(({ state }) => state)).toEqual(["done", "done", "done"]);
  });
});

it("while 100 tasks wait at the provider, another run takes no longer", async () => {
  const other: StepDefinition = { key: "other", units: () => Array.from({ length: 40 }, (_, i) => `u${i}`), run: () => new Promise((done) => setTimeout(() => done(undefined), 5)) };
  const timed = async () => {
    const { runId } = await queued("trial");
    const start = performance.now();
    await execute(runId, other);
    expect((await stateOf(runId)).status).toBe("done");
    return performance.now() - start;
  };
  await timed();
  const { runId } = await queued();
  // The provider is slow to answer the round, so that anything the round held would be held for that long.
  fake.control({ hold: true, slowFreeMs: 4000 });
  await execute(runId, asking(100));
  const [alone, beside]: number[][] = [[], []];
  // By turns, so that a machine that gets slower meanwhile slows both down.
  for (let i = 0; i < 5; i++) {
    alone.push(await timed());
    let over = false;
    const round = collectOrders().then(() => (over = true));
    beside.push(await timed());
    // It really ran beside: a run that waited for the round would end after it.
    expect(over).toBe(false);
    await round;
  }
  expect(await stateOf(runId)).toMatchObject({ status: "running", done: 0 });
  // The fastest of five: what the machine does meanwhile only makes one slower. 20 % is the limit.
  expect(Math.min(...beside)).toBeLessThan(Math.min(...alone) * 1.2);
}, 60_000);

describe("when the provider fails", () => {
  it("[R.4] a charged order that failed keeps its cost, is not paid again and fails its question only", async () => {
    const { siteId, runId } = await queued();
    await execute(runId, asking(3));
    fake.control({ code: { status: 40103, at: "task", cost: 0 }, once: true });
    await collectOrders();
    await execute(runId, asking(3));
    expect(await stateOf(runId)).toMatchObject({ status: "failed", done: 2, error: "provider_error" });
    expect((await calls(siteId)).map(({ state, cost }) => `${state} ${cost}`).sort()).toEqual(["done 0.0012", "done 0.0012", "failed 0.0012"]);
    expect(fake.sent).toHaveLength(3);
  });

  it("a batch refused as a whole fails its questions, and the other batches are asked", async () => {
    const { runId } = await queued();
    fake.control({ code: { status: 40501, at: "top" }, once: true });
    await execute(runId, asking(120));
    await collectOrders();
    await execute(runId, asking(120));
    expect(await stateOf(runId)).toMatchObject({ status: "failed", done: 20, error: "request_refused" });
  });

  it("an answer that can never be read lets others pass and ends after the limit; an outage alone gives nothing up", async () => {
    const { siteId, runId } = await queued();
    await execute(runId, asking(1));
    fake.control({ raw: { status: 200, text: "not json" } });
    await collectOrders(inHours(1));
    expect(await calls(siteId)).toMatchObject([{ state: "ordered", checkedAt: expect.any(Date) }]);
    fake.control({ breaks: "after" });
    await collectOrders(inHours(80));
    expect(await calls(siteId)).toMatchObject([{ state: "ordered" }]);
    fake.control({ raw: { status: 200, text: "not json" } });
    await collectOrders(inHours(81));
    expect(await calls(siteId)).toMatchObject([{ state: "failed", code: "not_understood", cost: "0.0012", rawResponseId: expect.any(String) }]);
    await execute(runId, asking(1));
    expect(await stateOf(runId)).toMatchObject({ status: "failed", error: "not_understood" });
  });

  it("a database that fails for a moment does not end a paid step: the same run goes on and pays nothing again", async () => {
    const { siteId, runId } = await queued();
    await execute(runId, asking(3));
    await collectOrders();
    const real = db.transaction.bind(db) as typeof db.transaction;
    let asked = 0;
    // The first two are the engine's: taking the run and starting the step. The third takes an answer.
    const broken = vi.spyOn(db, "transaction").mockImplementation(((...work: Parameters<typeof real>) => (++asked === 3 ? Promise.reject(new Error("timeout exceeded when trying to connect")) : real(...work))) as typeof real);
    await expect(execute(runId, asking(3))).rejects.toThrow("timeout exceeded");
    broken.mockRestore();
    expect(await stateOf(runId)).toMatchObject({ status: "running", step: "running" });
    await execute(runId, asking(3));
    expect(await stateOf(runId)).toMatchObject({ status: "done", done: 3 });
    expect(await calls(siteId)).toHaveLength(3);
    expect(fake.sent).toHaveLength(3);
  });

  it("an order that the provider keeps refusing to hand over is not given up while the provider keeps its answer", async () => {
    const { siteId, runId } = await queued();
    await execute(runId, asking(1));
    fake.control({ code: { status: 40200, at: "task" } });
    await collectOrders(inMinutes(20));
    expect(await calls(siteId)).toMatchObject([{ state: "ordered", checkedAt: expect.any(Date) }]);
    // The first look after a long stop may meet trouble that passes.
    fake.control({ raw: { status: 502, text: "<html>" }, once: true });
    await collectOrders(inHours(80));
    fake.control({ code: { status: 40200, at: "task" } });
    await collectOrders(inHours(81));
    expect(await calls(siteId)).toMatchObject([{ state: "ordered" }]);
    await collectOrders(inHours(31 * 24));
    expect(await calls(siteId)).toMatchObject([{ state: "failed", code: "no_balance", cost: "0.0012" }]);
    await execute(runId, asking(1));
    expect(await stateOf(runId)).toMatchObject({ status: "failed", error: "no_balance" });
    expect(fake.sent).toHaveLength(1);
  });

  it("an outage longer than a few looks only delays", async () => {
    const { siteId, runId } = await queued();
    fake.control({ code: { status: 50000, at: "top" } });
    for (let look = 0; look < 6; look++) await execute(runId, asking(2));
    expect(await stateOf(runId)).toMatchObject({ status: "running", step: "running", done: 0 });
    // Each look after the first asks with one question only: two rows, then one a look.
    expect(await calls(siteId)).toHaveLength(7);
    fake.control({});
    await execute(runId, asking(2));
    await collectOrders();
    await execute(runId, asking(2));
    expect(await stateOf(runId)).toMatchObject({ status: "done", done: 2 });
  });

  it("questions refused for three days without a break end with the reason; what was ordered before is still taken", async () => {
    const { siteId, runId } = await queued();
    const chat: QueueQuestion = { endpoint: "chatgpt_answer", params: { keyword: "pytanie", location_code: 2616, language_code: "pl", force_web_search: true }, rhythm: "always_new", repeat: 1 };
    const both = (questions: Record<string, QueueQuestion>) => queueStep({ key: "ask", questions: () => questions, store: async (_, first) => (await first(), async () => {}) });
    const step = both({ paid: chat, refused: question(1), alsoRefused: question(2) });
    await execute(runId, both({ paid: chat }));
    fake.control({ code: { status: 40202, at: "task" } });
    await execute(runId, step);
    await execute(runId, step);
    // After the first refusal one question is enough to find out.
    expect((await calls(siteId)).filter(({ state }) => state === "released")).toHaveLength(3);

    const [{ runStepId }] = await calls(siteId);
    const refusedAt = (minutesAgo: number) => ({ endpoint: "google_results", mode: "queue", siteId, runStepId, unit: "refused", askKey: "r", shared: true, parameters: {}, state: "released", code: "too_many", cost: "0", settledAt: new Date(), createdAt: inMinutes(-minutesAgo) }) as const;
    // One refusal from before a long pause is no reason to give up now.
    await db.insert(providerCall).values(refusedAt(80 * 60));
    await execute(runId, step);
    expect((await calls(siteId)).some(({ state }) => state === "failed")).toBe(false);

    await db.insert(providerCall).values(Array.from({ length: 90 }, (_, i) => refusedAt((i + 1) * 50)));
    await execute(runId, step);
    expect((await calls(siteId)).filter(({ state }) => state === "failed")).toMatchObject([{ code: "too_many", cost: "0" }, { code: "too_many", cost: "0" }]);
    expect(await stateOf(runId)).toMatchObject({ status: "running", step: "running" });
    fake.control({});
    await collectOrders();
    await execute(runId, step);
    expect(await stateOf(runId)).toMatchObject({ status: "failed", done: 1, error: "too_many" });
    expect((await calls(siteId)).filter(({ endpoint }) => endpoint === "chatgpt_answer")).toMatchObject([{ state: "done" }]);
  });

  it("credentials that go or stop working after everything was ordered are said, and the answers come later", async () => {
    const { runId } = await queued();
    await execute(runId, asking(2));
    vi.stubEnv("DATAFORSEO_PASSWORD", "changed-there");
    // Every order is asked about at least every 15 minutes.
    await collectOrders(inMinutes(20));
    expect(await db.select().from(providerError)).toMatchObject([{ code: "credentials_refused", pausedAt: expect.any(Date) }]);
    await execute(runId, asking(2));
    expect(await stateOf(runId)).toMatchObject({ status: "waiting", error: "credentials_refused" });
    await db.delete(providerError);
    vi.stubEnv("DATAFORSEO_LOGIN", "");
    vi.stubEnv("DATAFORSEO_PASSWORD", "");
    await resumeRuns(boss);
    await execute(runId, asking(2));
    expect(await stateOf(runId)).toMatchObject({ status: "waiting", error: "not_connected" });
    vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
    vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
    await collectOrders();
    await resumeRuns(boss);
    await execute(runId, asking(2));
    expect(await stateOf(runId)).toMatchObject({ status: "done", done: 2 });
    expect(fake.sent).toHaveLength(2);
  });

  it("an answer with values that cannot be stored does not keep the others from coming", async () => {
    const { siteId, runId } = await queued();
    await execute(runId, asking(8));
    fake.control({ result: { datetime: "2026-13-45 99:99:99 +00:00", keyword: "\0" }, once: true });
    await collectOrders();
    expect((await calls(siteId)).every(({ settledAt }) => settledAt)).toBe(true);
  });
});

describe("orders whose answer was lost", () => {
  it("are found by their tag and not ordered again", async () => {
    const { siteId, runId } = await queued();
    fake.control({ breaks: "after", once: true });
    await execute(runId, asking(100));
    expect((await calls(siteId)).every(({ state, taskId }) => state === "sending" && taskId === null)).toBe(true);
    await execute(runId, asking(100));
    await collectOrders(inMinutes(3));
    await execute(runId, asking(100));
    expect(await stateOf(runId)).toMatchObject({ status: "done", done: 100 });
    expect(fake.sent).toHaveLength(100);
    expect((await calls(siteId)).every(({ cost }) => cost === "0.0012")).toBe(true);
  });

  it("are ordered again only when a whole list that shows our other tags does not have them", async () => {
    const { siteId, runId } = await queued();
    const orphan = async () => (await db.insert(providerCall).values({ endpoint: "google_results", mode: "queue", siteId, runStepId: (await db.select({ id: runStep.id }).from(runStep).where(eq(runStep.runId, runId)))[0].id, unit: `lost-${crypto.randomUUID()}`, askKey: crypto.randomUUID(), shared: false, parameters: question("x").params }).returning())[0].id;
    await execute(runId, asking(1));
    const stateOfCall = async (id: string) => (await db.select({ state: providerCall.state }).from(providerCall).where(eq(providerCall.id, id)))[0].state;

    const id = await orphan();
    for (const list of ["no_tags", "empty", "fails"] as const) {
      fake.control({ list });
      await collectOrders(inMinutes(10));
      expect(await stateOfCall(id), list).toBe("sending");
    }
    fake.control({});
    await collectOrders(inMinutes(3));
    expect(await stateOfCall(id), "too early").toBe("sending");
    await collectOrders(inMinutes(6));
    expect(await stateOfCall(id)).toBe("released");

    const never = await orphan();
    fake.control({ list: "no_tags" });
    await collectOrders(inMinutes(61));
    expect(await stateOfCall(never)).toBe("unknown");
    expect((await monthCosts()).complete).toBe(false);
  });

  it("are not given up while the provider's list cannot be read", async () => {
    const { siteId, runId } = await queued();
    fake.control({ breaks: "after", once: true });
    await execute(runId, asking(3));
    fake.control({ list: "fails" });
    await collectOrders(inHours(3));
    expect((await calls(siteId)).every(({ state }) => state === "sending")).toBe(true);
    fake.control({});
    await collectOrders(inHours(4));
    await execute(runId, asking(3));
    expect(await stateOf(runId)).toMatchObject({ status: "done", done: 3 });
    expect(fake.sent).toHaveLength(3);
  });

  it("a task that does not come back is lost only when the provider, asked after the limit, does not have it", async () => {
    const { siteId, runId } = await queued();
    fake.control({ hold: true });
    await execute(runId, asking(2));
    await collectOrders(inHours(71));
    expect((await calls(siteId)).map(({ state }) => state)).toEqual(["ordered", "ordered"]);
    // After a weekend without a worker the answers are ready: they are taken, however late.
    fake.control({});
    fake.control({ hold: true, once: true });
    await collectOrders(inHours(80));
    expect((await calls(siteId)).map(({ state }) => state).sort()).toEqual(["done", "lost"]);
    await execute(runId, asking(2));
    expect(await stateOf(runId)).toMatchObject({ status: "failed", done: 1, error: "did_not_come_back" });
  });
});

it("a worker killed at any moment orders each question once and stores each result once", async () => {
  const { siteId, runId } = await queued();
  const units = 30;
  const crash = asking(units);
  // Stops the run after a random number of stored units, as a killed worker does, and loses some replies.
  for (let i = 0; i < 12; i++) {
    const stopping = new AbortController();
    let left = 1 + Math.floor(Math.random() * 6);
    const broken: StepDefinition = { ...crash, run: async (unit, context) => (--left < 0 ? (stopping.abort(), Promise.reject(new Error("killed"))) : crash.run(unit, context)) };
    fake.control(i % 3 === 0 ? { breaks: "after", once: true } : {});
    await execute(runId, broken, stopping.signal).catch(() => {});
    await collectOrders(inMinutes(3 + i));
  }
  fake.control({});
  await collectOrders(inMinutes(20));
  await execute(runId, crash);
  expect(await stateOf(runId)).toMatchObject({ status: "done", done: units });
  const counted = Map.groupBy(fake.tasks, (task) => task.data.keyword);
  expect([...counted.values()].map((tasks) => tasks.length)).toEqual(Array(units).fill(1));
  expect((await calls(siteId)).filter(({ state }) => state === "done")).toHaveLength(units);
  const results = await db.select({ unit: runResult.unit }).from(runResult).innerJoin(runStep, eq(runStep.id, runResult.runStepId)).where(eq(runStep.runId, runId));
  expect(results).toHaveLength(units);
  expect(await db.$count(runEvent, and(eq(runEvent.runId, runId), eq(runEvent.type, "result_stored")))).toBe(units);
});

it("an immediate call of a process that died is ended and frees its place", async () => {
  const { siteId } = await queued();
  const [{ id }] = await db.insert(providerCall).values({ endpoint: "google_results", mode: "live", siteId, askKey: "dead", shared: true, parameters: {} }).returning();
  await collectOrders(new Date(Date.now() + DEAD_CALL_MS + 1000));
  expect(await calls(siteId)).toMatchObject([{ id, state: "unknown", code: "outcome_unknown" }]);
});

it("a charge corrected later is the one that counts, also for a call whose outcome nobody knew", async () => {
  const { siteId, runId } = await queued();
  await execute(runId, asking(2));
  await collectOrders();
  fake.tasks[0].cost = 0;
  const [{ id }] = await db.insert(providerCall).values({ endpoint: "google_results", mode: "live", siteId, askKey: "u", shared: false, parameters: {}, state: "unknown", settledAt: new Date() }).returning();
  fake.tasks.push({ ...fake.tasks[1], id: "late", tag: id, data: { tag: id }, cost: 0.5 });
  await correctCosts();
  expect((await calls(siteId)).map(({ cost }) => Number(cost)).sort()).toEqual([0, 0.0012, 0.5]);
});
