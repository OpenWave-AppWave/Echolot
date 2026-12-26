import { setTimeout as pause } from "node:timers/promises";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { isUniqueViolation } from "@/platform/auth/access";
import { db, isDatabaseError, type Tx } from "@/platform/db/client";
import { run, runResult, runStep, site, UNDER_WAY } from "@/platform/db/schema";
import { noteProviderError, pausedProviders, pauseProvider } from "@/platform/providers/errors";
import { appendEvent } from "./events";
import { readingLimit } from "./reading-limit";
import { AT_LIMIT, type StepContext, type StepDefinition, StepError, type StepRegistry } from "./steps";

/** Another worker has the run, or it is gone with its site: nothing may be stored any more. */
class Lost extends Error {}

type Claimed = typeof run.$inferSelect;
type Step = typeof runStep.$inferSelect;
export type Timing = { tries: number; firstPauseMs: number };
const TIMING: Timing = { tries: 4, firstPauseMs: 2000 };

/**
 * Works through a run from wherever it stands. Safe to call again at any moment, also while an older call still runs: the
 * older one holds an older lease and stores nothing more.
 */
export async function executeRun(runId: string, registry: StepRegistry, signal: AbortSignal, timing = TIMING) {
  const claimed = await claim(runId, registry);
  if (!claimed) return;
  const shared = { siteId: claimed.siteId, runId, parameters: claimed.parameters, signal };
  try {
    const steps = await db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position));
    for (const step of steps) {
      const definition = registry[claimed.kind]?.find(({ key }) => key === step.key);
      if (step.status === "done" || step.status === "failed" || (step.status === "waiting" && step.errorCode === AT_LIMIT)) continue;
      if (definition?.needs && !(await haveEnded(runId, definition.needs))) continue;
      if (definition) await executeStep(claimed, step, definition, { ...shared, runStepId: step.id }, timing);
      else await endStep(claimed, step, "failed", "step_unknown");
    }
    await finish(claimed);
  } catch (error) {
    if (!(error instanceof Lost)) throw error;
  }
}

const haveEnded = async (runId: string, keys: string[]) => !(await db.select({ id: runStep.id }).from(runStep).where(and(eq(runStep.runId, runId), inArray(runStep.key, keys), notInArray(runStep.status, ["done", "failed"]))).limit(1)).length;

/** Takes the run with a new lease. Null when there is nothing to take: it ended, is gone, or a newer one is under way. */
async function claim(runId: string, registry: StepRegistry): Promise<Claimed | null> {
  try {
    return await db.transaction(async (tx) => {
      const [found] = await tx.select({ siteId: run.siteId }).from(run).where(eq(run.id, runId));
      if (!found || !(await lockSite(tx, found.siteId))) return null;
      const [before] = await tx.select().from(run).where(eq(run.id, runId)).for("update");
      // A failed one comes back when an admin runs its job again.
      if (!before || !([...UNDER_WAY, "failed"] as string[]).includes(before.status)) return null;
      // Kept from the first start, so that a new limit of the instance neither frees a run nor stops one.
      const limit = before.readingLimit ?? String(await readingLimit(tx));
      const [taken] = await tx
        .update(run)
        .set({ status: "running", lease: before.lease + 1, startedAt: before.startedAt ?? new Date(), finishedAt: null, resumeAt: null, readingLimit: limit })
        .where(eq(run.id, runId))
        .returning();
      const steps = (registry[taken.kind] ?? []).map(({ key, platform, provider }, position) => ({ runId, position, key, platform, provider }));
      if (steps.length) await tx.insert(runStep).values(steps).onConflictDoNothing();
      if (!before.startedAt) await appendEvent(tx, { siteId: taken.siteId, runId, type: "run_started" });
      return taken;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return null;
    throw error;
  }
}

const lockSite = async (tx: Tx, siteId: string) => (await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("key share")).length > 0;

/** A transaction that stores something only while this worker still holds the run. Locks: site, run, then events. */
function whileHeld<T>({ id, siteId, lease }: Claimed, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    if (!(await lockSite(tx, siteId))) throw new Lost();
    const held = await tx.select({ id: run.id }).from(run).where(and(eq(run.id, id), eq(run.lease, lease), eq(run.status, "running"))).for("update");
    if (!held.length) throw new Lost();
    return work(tx);
  });
}

async function executeStep(claimed: Claimed, step: Step, definition: StepDefinition, context: StepContext, timing: Timing) {
  const { siteId, id: runId } = claimed;
  const paused = definition.provider ? (await pausedProviders()).find(({ provider }) => provider === definition.provider) : undefined;
  if (paused) return endStep(claimed, step, "waiting", paused.code, paused.provider);
  /** Why it is not over yet. */
  let pending: string | undefined;
  let failed: StepFailure | undefined;
  let asking = false;
  try {
    const units = [...new Set(await attempt(() => definition.units(context), context.signal, timing))];
    // Nothing to do is not "done": the step had nothing to measure.
    if (!units.length) throw new StepFailure({ kind: "final", code: "no_units" });
    asking = true;
    await whileHeld(claimed, async (tx) => {
      // Ordered answers and those of units side by side come in bunches: the time between two says nothing about whether one is late.
      const usualGapMs = step.startedAt || definition.order || definition.atOnce ? step.usualGapMs : await usualGap(tx, claimed, step.key);
      await tx.update(runStep).set({ status: "running", total: units.length, errorCode: null, startedAt: step.startedAt ?? new Date(), usualGapMs }).where(eq(runStep.id, step.id));
      if (step.status !== "running") await appendEvent(tx, { siteId, runId, runStepId: step.id, type: "step_started", done: step.done, total: units.length });
    });
    // What it was before: a step that waits once more says so again.
    step.status = "running";
    const stored = new Set((await db.select({ unit: runResult.unit }).from(runResult).where(eq(runResult.runStepId, step.id))).map(({ unit }) => unit));
    const missing = units.filter((unit) => !stored.has(unit));
    if (definition.order && missing.length) {
      try {
        await attempt(() => definition.order!(missing, context), context.signal, timing);
      } catch (error) {
        // What is already ordered can be taken all the same.
        if (!(error instanceof StepFailure) || error.reason.kind !== "later") throw error;
        pending = error.reason.code;
      }
    }
    const one = async (unit: string) => {
      let store;
      try {
        store = await attempt(() => definition.run(unit, context), context.signal, timing);
      } catch (error) {
        if (!(error instanceof StepFailure) || !["later", "unit", ...(definition.apart ? ["retry"] : [])].includes(error.reason.kind)) throw error;
        if (error.reason.kind === "later") pending = error.reason.code;
        else failed ??= error;
        return;
      }
      await whileHeld(claimed, async (tx) => {
        const [added] = await tx.insert(runResult).values({ runStepId: step.id, unit }).onConflictDoNothing().returning();
        if (!added) return;
        const unusable = (await store?.(tx)) === "unusable";
        const [{ done, total }] = await tx.update(runStep).set({ done: sql`${runStep.done} + ${unusable ? 0 : 1}` }).where(eq(runStep.id, step.id)).returning();
        await appendEvent(tx, { siteId, runId, runStepId: step.id, type: "result_stored", unit, code: unusable ? "incomplete" : null, done, total });
      });
    };
    await sideBySide(missing, definition.atOnce ?? 1, one);
  } catch (error) {
    if (!(error instanceof StepFailure)) throw error;
    const { kind, code } = error.reason;
    if (kind === "skip" && !asking) return endStep(claimed, step, "done", code);
    // The one that failed: a step of one provider may ask another on the way.
    const provider = error.reason.provider ?? definition.provider;
    // Nothing was asked, or the step itself decided to stop, so it is no error of the provider.
    if (provider && (asking || kind === "provider") && kind !== "final") {
      if (kind !== "provider") await noteProviderError(provider, code);
      // Whoever names the provider has paused it already. Again would undo what a person did about it meanwhile.
      else if (!error.reason.provider) await pauseProvider(provider, code);
    }
    return endStep(claimed, step, kind === "provider" ? "waiting" : "failed", code, provider);
  }
  // It stays running, without a worker, until the run is looked at again. In the provider's queue the work goes on; otherwise
  // it stands, and says why.
  if (pending) return pending === "in_queue" ? undefined : void (await whileHeld(claimed, (tx) => tx.update(runStep).set({ errorCode: pending }).where(eq(runStep.id, step.id))));
  const blamed = failed && (failed.reason.provider ?? definition.provider);
  if (blamed) await noteProviderError(blamed, failed!.reason.code);
  const [{ done, total }] = await db.select({ done: runStep.done, total: runStep.total }).from(runStep).where(eq(runStep.id, step.id));
  const code = failed?.reason.code ?? (done < total! ? "incomplete" : undefined);
  await endStep(claimed, step, code ? "failed" : "done", code, definition.provider ?? null);
}

/** After an error nothing new is started, but what is under way is stored first: it may be paid for. */
async function sideBySide(units: string[], atOnce: number, one: (unit: string) => Promise<void>) {
  const left = [...units];
  const errors: unknown[] = [];
  const lane = async () => {
    for (let unit = left.shift(); unit !== undefined && !errors.length; unit = left.shift()) await one(unit).catch((error: unknown) => errors.push(error));
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, units.length) }, lane));
  // A lost run or database ends the work, whatever else happened: the queue takes the run up again.
  if (errors.length) throw errors.find((error) => !(error instanceof StepFailure)) ?? errors[0];
}

const endStep = (claimed: Claimed, step: Step, status: "done" | "waiting" | "failed", errorCode: string | null = null, provider = step.provider) =>
  whileHeld(claimed, async (tx) => {
    const [{ done, total }] = await tx.update(runStep).set({ status, errorCode, provider, finishedAt: status === "waiting" ? null : new Date() }).where(eq(runStep.id, step.id)).returning();
    if (step.status !== status) await appendEvent(tx, { siteId: claimed.siteId, runId: claimed.id, runStepId: step.id, type: `step_${status}`, code: errorCode, done, total });
  });

/** The step's own code failed, not our storing: that one goes to the queue, which tries the run again. */
class StepFailure extends Error {
  constructor(readonly reason: { kind: StepError["kind"]; code: string; provider?: string }) {
    super(reason.code);
  }
}

/** Repeats what is marked safe to repeat, after a pause that doubles and has a random part. */
async function attempt<T>(work: () => Promise<T> | T, signal: AbortSignal, { tries, firstPauseMs }: Timing): Promise<T> {
  for (let tried = 1; ; tried++) {
    signal.throwIfAborted();
    try {
      return await work();
    } catch (error) {
      signal.throwIfAborted();
      // Ending the step here would drop what was already paid for: the queue takes up the same run again.
      if (isDatabaseError(error)) throw error;
      const known = error instanceof StepError && /^\w{1,40}$/.test(error.code);
      if (!known || error.kind !== "retry" || tried >= tries) {
        // The name only: a message may quote what a provider answered.
        if (!known) console.error(`step failed: ${error instanceof Error ? error.name : "error"}`);
        throw new StepFailure(known ? { kind: error.kind, code: error.code, provider: error.provider } : { kind: "final", code: "unknown" });
      }
      await pause(firstPauseMs * 2 ** (tried - 1) * (0.5 + Math.random()), undefined, { signal });
    }
  }
}

/** The median time a result of this step took in the last 10 finished runs of the kind for this site, or null. */
async function usualGap(tx: Tx, { siteId, kind }: Claimed, key: string): Promise<number | null> {
  const { rows } = await tx.execute<{ gap: number | null }>(sql`
    select round(percentile_cont(0.5) within group (order by gap))::int as gap from (
      select e.type, extract(epoch from e.at - lag(e.at) over (partition by e.run_step_id order by e.id)) * 1000 as gap
      from run_event e join run_step s on s.id = e.run_step_id
      where e.type in ('step_started', 'result_stored') and s.key = ${key} and s.status = 'done' and s.run_id in (
        select id from run where site_id = ${siteId} and kind = ${kind} and status in ('done', 'partial') order by created_at desc limit 10
      )
    ) gaps where gap is not null and type = 'result_stored'`);
  return rows[0].gap;
}

/** How soon a run that waits for a provider's queue is looked at again. */
const LOOK_AGAIN_MS = 60_000;

/**
 * The run ends as its steps did. While a paused provider keeps one of them, it stays under way; while one waits for answers
 * that were ordered, it is put aside until `resume_at` (`resumeRuns`).
 */
const finish = (claimed: Claimed) =>
  whileHeld(claimed, async (tx) => {
    const steps = await tx.select({ status: runStep.status }).from(runStep).where(eq(runStep.runId, claimed.id));
    const all = (status: Step["status"]) => steps.every((step) => step.status === status);
    if (steps.some((step) => step.status === "running")) {
      await tx.update(run).set({ resumeAt: new Date(Date.now() + LOOK_AGAIN_MS) }).where(eq(run.id, claimed.id));
      return;
    }
    const waits = steps.some((step) => step.status === "waiting");
    const status = waits ? "waiting" : all("done") ? "done" : all("failed") ? "failed" : "partial";
    await tx.update(run).set({ status, finishedAt: waits ? null : new Date() }).where(eq(run.id, claimed.id));
    if (!waits) await appendEvent(tx, { siteId: claimed.siteId, runId: claimed.id, type: "run_finished", code: status });
  });

/** The queue gave up on the run: without this it would stay under way and block its kind for ever. */
export async function failRun(runId: string) {
  await db.transaction(async (tx) => {
    const [found] = await tx.select({ siteId: run.siteId }).from(run).where(eq(run.id, runId));
    if (!found || !(await lockSite(tx, found.siteId))) return;
    const [failed] = await tx
      .update(run)
      .set({ status: "failed", finishedAt: new Date(), resumeAt: null, lease: sql`${run.lease} + 1` })
      .where(and(eq(run.id, runId), inArray(run.status, [...UNDER_WAY])))
      .returning();
    if (!failed) return;
    await tx.update(runStep).set({ status: "queued" }).where(and(eq(runStep.runId, runId), eq(runStep.status, "running")));
    await appendEvent(tx, { siteId: failed.siteId, runId, type: "run_finished", code: "failed" });
  });
}
