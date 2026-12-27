import { asc, eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, providerError, run, runEvent, type RunKind, runPlan, runResult, runStep, site } from "@/platform/db/schema";
import type { AdminStep } from "@/platform/auth/access";
import { noteProviderError, pausedProviders, stopProvider } from "@/platform/providers/errors";
import { newSite } from "@/test/sites";
import { appendEvent } from "./events";
import { executeRun, failRun } from "./execute-run";
import { raiseReadingLimit } from "./reading-limit";
import { resumeRuns, startDuePlans, startRun } from "./start-run";
import { AT_LIMIT, queueOf, type StepDefinition, StepError } from "./steps";

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  for (const kind of ["trial", "cycle", "test"] as const) await boss.createQueue(queueOf(kind));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.$client.end();
});

const FAST = { tries: 4, firstPauseMs: 1 };
const alive = () => new AbortController().signal;
const step = (key: string, units: string[], work: StepDefinition["run"] = async () => {}, more: Partial<StepDefinition> = {}): StepDefinition => ({ key, units: () => units, run: work, ...more });
let sites = 0;
async function queued(kind: RunKind = "trial") {
  const { id: siteId } = await newSite(`engine-${++sites}.example`);
  const started = await startRun(boss, { siteId, kind });
  if (!started.ok) throw new Error(started.error);
  return { siteId, runId: started.runId };
}
const execute = (runId: string, steps: StepDefinition[], signal = alive()) => executeRun(runId, { trial: steps }, signal, FAST);
const status = async (runId: string) => (await db.select({ status: run.status }).from(run).where(eq(run.id, runId)))[0].status;
const stepsOf = (runId: string) => db.select({ key: runStep.key, status: runStep.status, done: runStep.done, total: runStep.total, errorCode: runStep.errorCode }).from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position));
const eventsOf = (runId: string) => db.select().from(runEvent).where(eq(runEvent.runId, runId)).orderBy(asc(runEvent.id));

describe("starting", () => {
  it("stores the run with its job; a second one of the kind waits for the end of the first", async () => {
    const { siteId, runId } = await queued();
    expect(await boss.getJobById(queueOf("trial"), runId)).toMatchObject({ id: runId, data: { runId } });
    const clicks = await Promise.all(Array.from({ length: 5 }, () => startRun(boss, { siteId, kind: "trial" })));
    expect(clicks).toEqual(Array(5).fill({ ok: false, error: "run_under_way" }));
    expect((await startRun(boss, { siteId, kind: "cycle" })).ok).toBe(true);
    await execute(runId, [step("one", ["a"])]);
    expect((await startRun(boss, { siteId, kind: "trial" })).ok).toBe(true);
  });

  it("refuses a kind without steps, a site that is gone and the test run where it is not allowed", async () => {
    const { id: siteId } = await newSite("refused.example");
    expect(await startRun(boss, { siteId, kind: "monthly" })).toEqual({ ok: false, error: "run_without_steps" });
    expect(await startRun(boss, { siteId: crypto.randomUUID(), kind: "trial" })).toEqual({ ok: false, error: "site_gone" });
    expect(await startRun(boss, { siteId, kind: "test" })).toEqual({ ok: false, error: "test_run_refused" });
  });

  it("a planned run starts once when its time has come, and waits for one under way", async () => {
    const { siteId, runId } = await queued();
    await db.update(site).set({ measureSince: new Date() }).where(eq(site.id, siteId));
    const startsAt = new Date("2026-12-28T06:00:00Z");
    await db.insert(runPlan).values([{ siteId, kind: "cycle", startsAt }, { siteId, kind: "trial", startsAt }]);
    const plans = () => db.select({ kind: runPlan.kind }).from(runPlan).where(eq(runPlan.siteId, siteId));
    await startDuePlans(boss, new Date(startsAt.getTime() - 1));
    expect(await plans()).toHaveLength(2);
    await Promise.all([startDuePlans(boss, startsAt), startDuePlans(boss, startsAt), startDuePlans(boss, startsAt)]);
    expect(await plans()).toEqual([{ kind: "trial" }]);
    expect(await db.$count(run, eq(run.siteId, siteId))).toBe(2);
    await execute(runId, [step("one", ["a"])]);
    await startDuePlans(boss, startsAt);
    expect(await plans()).toEqual([]);
    expect(await db.$count(run, eq(run.siteId, siteId))).toBe(3);
  });
});

describe("working", () => {
  it("[O.10] does the steps in order and stores each result with its event and its count", async () => {
    const { runId } = await queued();
    await execute(runId, [step("read", ["a", "b"]), step("ask", ["c"], undefined, { platform: "chatgpt" })]);
    expect(await status(runId)).toBe("done");
    expect(await stepsOf(runId)).toEqual([{ key: "read", status: "done", done: 2, total: 2, errorCode: null }, { key: "ask", status: "done", done: 1, total: 1, errorCode: null }]);
    expect((await eventsOf(runId)).map(({ type, unit, done, total }) => [type, unit, done, total].filter((v) => v !== null).join(" "))).toEqual([
      "run_queued", "run_started", "step_started 0 2", "result_stored a 1 2", "result_stored b 2 2", "step_done 2 2", "step_started 0 1", "result_stored c 1 1", "step_done 1 1", "run_finished",
    ]);
  });

  it("goes on after being cut off at any moment, and nothing exists twice", async () => {
    const units = Array.from({ length: 6 }, (_, i) => `u${i}`);
    for (let cut = 0; cut < 14; cut++) {
      const { runId } = await queued();
      const worker = new AbortController();
      let calls = 0;
      const work = async () => { if (calls++ === cut) worker.abort(); };
      const steps = [step("first", units, work), step("second", units, work)];
      await execute(runId, steps, worker.signal).catch(() => {});
      // Cut off in the last unit, nothing is left to do: the run ends.
      expect(await status(runId)).toBe(cut < 11 ? "running" : "done");
      await execute(runId, steps);
      expect(await status(runId)).toBe("done");
      const events = await eventsOf(runId);
      expect(events.filter(({ type }) => type === "result_stored").map(({ runStepId, unit }) => `${runStepId} ${unit}`)).toHaveLength(12);
      expect(new Set(events.map(({ type, runStepId, unit }) => `${type} ${runStepId} ${unit}`)).size).toBe(events.length);
      expect((await stepsOf(runId)).map(({ done }) => done)).toEqual([6, 6]);
    }
  });

  it("a worker that lost its run to another one stores nothing more", async () => {
    const { runId } = await queued();
    let wake = () => {};
    let asleep = () => {};
    const sleeping = new Promise<void>((resolve) => (asleep = resolve));
    const late = vi.fn(async () => {});
    const old = execute(runId, [step("one", ["a", "b"], async (unit) => { if (unit === "b") { asleep(); await new Promise<void>((resolve) => (wake = resolve)); } return late; })]);
    await sleeping;
    await execute(runId, [step("one", ["a", "b"])]);
    const before = await eventsOf(runId);
    wake();
    await old;
    expect(late).toHaveBeenCalledTimes(1);
    expect(await eventsOf(runId)).toEqual(before);
    expect(await stepsOf(runId)).toEqual([{ key: "one", status: "done", done: 2, total: 2, errorCode: null }]);
  });

  it("what a unit stores exists together with its count or not at all; the queue tries the run again", async () => {
    const { runId } = await queued();
    let broken = true;
    const steps = [step("one", ["a"], async () => async () => { if (broken) throw new Error("the database is gone"); })];
    await expect(execute(runId, steps)).rejects.toThrow();
    expect(await stepsOf(runId)).toMatchObject([{ status: "running", done: 0 }]);
    expect((await eventsOf(runId)).some(({ type }) => type === "result_stored")).toBe(false);
    broken = false;
    await execute(runId, steps);
    expect(await status(runId)).toBe("done");
  });
});

describe("errors", () => {
  it("repeats what is safe to repeat, a limited number of times", async () => {
    const { runId } = await queued();
    const passes = vi.fn(async () => { if (passes.mock.calls.length < 4) throw new StepError("retry", "timeout"); });
    const never = vi.fn(async () => { throw new StepError("retry", "timeout"); });
    await execute(runId, [step("passes", ["a"], passes), step("never", ["a"], never)]);
    expect([passes.mock.calls.length, never.mock.calls.length]).toEqual([4, 4]);
    expect(await stepsOf(runId)).toMatchObject([{ status: "done" }, { status: "failed", errorCode: "timeout" }]);
    expect(await status(runId)).toBe("partial");
  });

  it("a step that finds nothing to do is not done", async () => {
    const { runId } = await queued();
    await execute(runId, [step("none", [], undefined, { provider: "never_asked" })]);
    expect(await db.$count(providerError, eq(providerError.provider, "never_asked"))).toBe(0);
    expect(await stepsOf(runId)).toMatchObject([{ status: "failed", errorCode: "no_units" }]);
    expect(await status(runId)).toBe("failed");
  });

  it("an unknown error ends its step at once and leaves no message behind", async () => {
    const { runId } = await queued();
    const work = vi.fn(async () => { throw new Error("secret of a client"); });
    await execute(runId, [step("one", ["a"], work), step("two", ["a"])]);
    expect(work).toHaveBeenCalledTimes(1);
    expect(await stepsOf(runId)).toMatchObject([{ status: "failed", errorCode: "unknown" }, { status: "done" }]);
    expect(JSON.stringify([await eventsOf(runId), vi.mocked(console.error).mock.calls])).not.toContain("secret");
  });

  it("[S.3] a provider that needs a person is paused for every site; other steps go on and the run waits", async () => {
    const [first, second] = [await queued(), await queued()];
    const broke = vi.fn(async () => { throw new StepError("provider", "no_balance"); });
    const steps = [step("ask", ["a", "b"], broke, { provider: "answers" }), step("read", ["a"])];
    await execute(first.runId, steps);
    await execute(second.runId, steps);
    expect(broke).toHaveBeenCalledTimes(1);
    for (const { runId } of [first, second]) {
      expect(await stepsOf(runId)).toMatchObject([{ status: "waiting", errorCode: "no_balance" }, { status: "done" }]);
      expect(await status(runId)).toBe("waiting");
    }
    expect(await startRun(boss, { siteId: first.siteId, kind: "trial" })).toEqual({ ok: false, error: "run_under_way" });

    // Work that was already under way fails for another reason: the one of the pause stays.
    await noteProviderError("answers", "timeout");
    expect((await pausedProviders()).map(({ code }) => code)).toEqual(["no_balance"]);

    await db.update(providerError).set({ pausedAt: null });
    broke.mockImplementation(async () => undefined as never);
    await execute(first.runId, steps);
    expect(await status(first.runId)).toBe("done");
  });

  it("[W0.5] a step waits for those it needs, and a refusal before the first question is no error of its provider", async () => {
    await db.delete(providerError);
    const { runId } = await queued();
    const asked = vi.fn(async () => {});
    const steps = (type: string | null) => [
      step("read", ["a"], async () => { if (!type) throw new StepError("provider", "no_credits"); }, { provider: "model" }),
      step("market", [], asked, { provider: "answers", needs: ["read"], units: () => { if (type === "unknown") throw new StepError("final", "type_unknown"); return ["a"]; } }),
    ];
    await execute(runId, steps(null));
    expect(await stepsOf(runId)).toMatchObject([{ status: "waiting" }, { status: "queued", errorCode: null }]);
    expect(await status(runId)).toBe("waiting");
    expect(asked).not.toHaveBeenCalled();
    await db.delete(providerError);
    await execute(runId, steps("local"));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await status(runId)).toBe("done");

    const second = await queued();
    await execute(second.runId, steps("unknown"));
    expect(await stepsOf(second.runId)).toMatchObject([{ status: "done" }, { status: "failed", errorCode: "type_unknown" }]);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await db.$count(providerError)).toBe(0);
  });

  it("[O.10] what gave nothing usable is kept but not counted as done, and its step ends as incomplete", async () => {
    const { runId } = await queued();
    const work = vi.fn(async (unit: string) => async () => (unit === "b" ? ("unusable" as const) : undefined));
    // The run is cut between two looks: the end of the step must still know.
    const steps = (last: StepDefinition["run"]) => [step("ask", ["a", "b", "c"], (unit, context) => (unit === "c" ? last(unit, context) : work(unit))), step("other", ["x"])];
    await execute(runId, steps(async () => { throw new StepError("later", "in_queue"); }));
    await execute(runId, steps(work));
    expect(work).toHaveBeenCalledTimes(3);
    expect(await stepsOf(runId)).toMatchObject([{ status: "failed", errorCode: "incomplete", done: 2, total: 3 }, { status: "done" }]);
    expect(await status(runId)).toBe("partial");
  });

  it("a unit that keeps failing fails alone where the step says so, and a step that stops by itself is no error of its provider", async () => {
    await db.delete(providerError);
    const { runId } = await queued();
    const work = async (unit: string) => { if (unit === "a") throw new StepError("retry", "provider_error"); };
    await execute(runId, [step("lists", ["a", "b"], work, { apart: true }), step("whole", ["a", "b"], work), step("stop", ["a"], async () => { throw new StepError("final", "smoke_failed"); }, { provider: "answers" })]);
    expect(await stepsOf(runId)).toMatchObject([{ status: "failed", errorCode: "provider_error", done: 1 }, { status: "failed", done: 0 }, { status: "failed", errorCode: "smoke_failed" }]);
    expect(await db.$count(providerError)).toBe(0);
  });

  it("does units side by side up to the limit, and stores what is under way before a failure ends the step", async () => {
    await db.delete(providerError);
    const { runId } = await queued();
    let now = 0;
    let most = 0;
    const work = vi.fn(async (unit: string) => {
      most = Math.max(most, ++now);
      await new Promise((done) => setTimeout(done, unit === "b" ? 5 : 40));
      now--;
      if (unit === "b") throw new StepError("provider", "no_balance");
    });
    await execute(runId, [step("read", ["a", "b", "c", "d", "e"], work, { provider: "answers", atOnce: 3 })]);
    expect(most).toBe(3);
    expect(work.mock.calls.map(([unit]) => unit)).toEqual(["a", "b", "c"]);
    expect(await stepsOf(runId)).toMatchObject([{ status: "waiting", done: 2, total: 5 }]);
    await db.delete(providerError);
  });

  it("[S.3] a step whose provider asks for time says so and starts clean when it goes on", async () => {
    const { runId } = await queued();
    await execute(runId, [step("ask", ["a"], async () => { throw new StepError("later", "too_many"); })]);
    expect(await stepsOf(runId)).toMatchObject([{ status: "running", errorCode: "too_many" }]);
    await execute(runId, [step("ask", ["a"])]);
    expect(await stepsOf(runId)).toMatchObject([{ status: "done", errorCode: null }]);
  });

  it("[L.1] a step that asks a second provider on the way pauses that one, and the first goes on", async () => {
    await db.delete(providerError);
    const [first, second] = [await queued(), await queued()];
    const reads = step("read", ["a"], () => stopProvider("model", "key_refused"), { provider: "answers" });
    await execute(first.runId, [reads, step("ask", ["a"], undefined, { provider: "answers" })]);
    expect((await pausedProviders()).map(({ provider, code }) => [provider, code])).toEqual([["model", "key_refused"]]);
    expect(await stepsOf(first.runId)).toMatchObject([{ status: "waiting", errorCode: "key_refused" }, { status: "done" }]);
    expect(await status(first.runId)).toBe("waiting");
    // Once it goes on, the step is its own provider's again.
    await db.delete(providerError);
    await execute(first.runId, [step("read", ["a"], undefined, { provider: "answers" }), step("ask", ["a"], undefined, { provider: "answers" })]);
    expect((await db.select({ provider: runStep.provider }).from(runStep).where(eq(runStep.runId, first.runId))).map(({ provider }) => provider)).toEqual(["answers", "answers"]);
    // A unit that fails is noted at the one that failed, also when the step names no provider.
    await execute(second.runId, [step("read", ["a"], async () => { throw new StepError("unit", "wrong_shape", "model"); })]);
    expect((await db.select().from(providerError)).map(({ provider }) => provider)).toEqual(["model"]);
    await db.delete(providerError);
  });

  it("[U.5] a step at the limit of its run waits, pauses no provider and is not taken up again until an admin raises the limit", async () => {
    await db.delete(providerError);
    const { siteId, runId } = await queued();
    const asked = vi.fn(async () => { throw new StepError("provider", AT_LIMIT, "model"); });
    const steps = [step("read", ["a"], asked, { provider: "model" }), step("other", ["x"])];
    const raise = (limit: number, of = siteId) => db.transaction((tx) => raiseReadingLimit({ tx, id: "admin" } as AdminStep, { siteId: of, runId, limit }));
    await execute(runId, steps);
    expect(await stepsOf(runId)).toMatchObject([{ status: "waiting", errorCode: AT_LIMIT }, { status: "done" }]);
    expect(await db.$count(providerError)).toBe(0);
    await resumeRuns(boss);
    expect(await status(runId)).toBe("waiting");
    await execute(runId, steps);
    expect(asked).toHaveBeenCalledTimes(1);

    expect(await raise(1)).toEqual({ ok: false, error: "limit_not_higher" });
    expect(await raise(1001)).toEqual({ ok: false, error: "limit_not_higher" });
    expect(await raise(2, (await newSite("not-its.example")).id)).toEqual({ ok: false, error: "run_changed" });
    expect(await raise(2)).toEqual({ ok: true });
    expect(await raise(3)).toEqual({ ok: false, error: "run_changed" });
    await resumeRuns(boss);
    expect(await status(runId)).toBe("queued");
    await execute(runId, steps);
    expect((await eventsOf(runId)).filter(({ type }) => type === "step_waiting")).toHaveLength(2);
    expect((await db.select({ limit: run.readingLimit }).from(run).where(eq(run.id, runId)))[0].limit).toBe("2");
  });

  it("[U.5] a run keeps the limit it started with, also one that began before there was any", async () => {
    const saved = { value: "0.75", updatedAt: new Date() };
    const limitOf = async (runId: string) => (await db.select({ limit: run.readingLimit }).from(run).where(eq(run.id, runId)))[0].limit;
    const [usual, own, old] = [await queued(), await queued(), await queued()];
    // As the released version left it: a run that waits, without a limit.
    await db.update(run).set({ status: "waiting", startedAt: new Date(), lease: 1 }).where(eq(run.id, old.runId));
    const wait = [step("ask", ["a"], async () => { throw new StepError("later", "in_queue"); })];
    await execute(usual.runId, wait);
    try {
      await db.insert(appSetting).values({ name: "reading_limit", ...saved }).onConflictDoUpdate({ target: appSetting.name, set: saved });
      for (const { runId } of [usual, own, old]) await execute(runId, wait);
      expect(await Promise.all([usual, own, old].map(({ runId }) => limitOf(runId)))).toEqual(["1", "0.75", "0.75"]);
    } finally {
      await db.delete(appSetting).where(eq(appSetting.name, "reading_limit"));
    }
  });

  it("a run the queue gave up on fails, frees its kind, and an admin can bring it back", async () => {
    const { siteId, runId } = await queued();
    await expect(execute(runId, [step("one", ["a"], async () => async () => { throw new Error("x"); })])).rejects.toThrow();
    await failRun(runId);
    await failRun(runId);
    expect(await status(runId)).toBe("failed");
    expect((await eventsOf(runId)).filter(({ type }) => type === "run_finished")).toHaveLength(1);
    const next = await startRun(boss, { siteId, kind: "trial" });
    if (!next.ok) throw new Error(next.error);
    // While a newer one is under way the old one stays as it is.
    await execute(runId, [step("one", ["a"])]);
    expect(await status(runId)).toBe("failed");
    await execute(next.runId, [step("one", ["a"])]);
    await execute(runId, [step("one", ["a"])]);
    expect(await status(runId)).toBe("done");
  });
});

it("nothing is stored for a site that was removed in the middle", async () => {
  const { siteId, runId } = await queued();
  await execute(runId, [step("one", ["a", "b"], async (unit) => { if (unit === "b") await db.delete(site).where(eq(site.id, siteId)); })]);
  expect(await db.$count(run, eq(run.id, runId))).toBe(0);
  expect(await db.$count(runEvent, eq(runEvent.siteId, siteId))).toBe(0);
});

it("the usual time between events comes from earlier finished runs of the same site", async () => {
  const { siteId, runId } = await queued();
  const slow = step("one", ["a", "b", "c"], async () => { await new Promise((resolve) => setTimeout(resolve, 60)); });
  await execute(runId, [slow]);
  const again = await startRun(boss, { siteId, kind: "trial" });
  if (!again.ok) throw new Error(again.error);
  await execute(again.runId, [slow]);
  const gaps = await db.select({ runId: runStep.runId, gap: runStep.usualGapMs }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(eq(run.siteId, siteId)).orderBy(asc(run.createdAt));
  expect(gaps[0].gap).toBeNull();
  expect(gaps[1].gap).toBeGreaterThanOrEqual(55);
  expect(gaps[1].gap).toBeLessThan(1000);
});

it("[S.2] the usual time of a step with one unit is the time of that unit", async () => {
  const { siteId, runId } = await queued();
  const slow = step("one", ["a"], async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
  await execute(runId, [slow]);
  const again = await startRun(boss, { siteId, kind: "trial" });
  if (!again.ok) throw new Error(again.error);
  await execute(again.runId, [slow]);
  const [{ gap }] = await db.select({ gap: runStep.usualGapMs }).from(runStep).where(eq(runStep.runId, again.runId));
  expect(gap).toBeGreaterThanOrEqual(95);
});

it("a reader who goes on after the last id it saw misses no event of simultaneous writers", async () => {
  const { id: siteId } = await newSite("ordered.example");
  const seen: number[] = [];
  let writing = true;
  const reader = (async () => {
    for (;;) {
      const last = !writing;
      const rows = await db.select({ id: runEvent.id }).from(runEvent).where(eq(runEvent.siteId, siteId)).orderBy(asc(runEvent.id));
      seen.push(...rows.map(({ id }) => id).filter((id) => id > (seen.at(-1) ?? 0)));
      if (last) return;
    }
  })();
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let i = 0; i < 15; i++) await db.transaction(async (tx) => { await appendEvent(tx, { siteId, type: "site_changed" }); await new Promise((resolve) => setTimeout(resolve, Math.random() * 4)); });
    }),
  );
  writing = false;
  await reader;
  expect(seen).toHaveLength(120);
  expect(await db.$count(runResult)).toBeGreaterThan(0);
});
