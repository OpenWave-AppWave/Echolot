import { and, desc, eq, inArray, lt, type SQL } from "drizzle-orm";
import { isReadOld, readAgain } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { MEASUREMENTS, run, runScore, site } from "@/platform/db/schema";
import type { StepDefinition } from "@/platform/runs/steps";
import { READING_VERSION } from "./rubric";
import { type Deps, scoring } from "./store";

/** Runs that measure the website: only they are scored. */
const measuring = and(inArray(run.kind, [...MEASUREMENTS]), inArray(run.status, ["done", "partial"]));
/** The runs a result is counted for: the last one, and point zero, on which the tasks rest whatever measured later. */
async function counted(siteId: string) {
  const last = async (of?: SQL) => (await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), measuring, of)).orderBy(desc(run.createdAt)).limit(1)).map(({ id }) => id);
  return [...new Set([...(await last(eq(run.kind, "point_zero"))), ...(await last())])];
}

/** Older rules counted it, or nothing has counted it yet and they read its pages: a run that went on through an upgrade. */
const isOld = async (runId: string) => {
  const [last] = await db.select({ rulesVersion: runScore.rulesVersion }).from(runScore).where(eq(runScore.runId, runId)).orderBy(desc(runScore.version)).limit(1);
  return last ? last.rulesVersion < READING_VERSION : isReadOld(runId);
};
/** Before such a run is scored, what it stored is read again. */
const bringUp = async (siteId: string, runId: string) => void ((await isOld(runId)) && (await readAgain(siteId, runId)));

/** The last step of a run that measures, and of one that reads the answers again: then the runs of `counted` are scored. */
export const scoreStep = (after: string[], deps: Deps): StepDefinition => ({
  key: "score_run",
  needs: after,
  units: () => ["score"],
  async run(_, { siteId, runId }) {
    const [own] = await db.select({ kind: run.kind }).from(run).where(eq(run.id, runId));
    const isMeasured = !!own && (MEASUREMENTS as readonly string[]).includes(own.kind);
    const stores: Awaited<ReturnType<typeof scoring>>[] = [];
    for (const scored of isMeasured ? [runId] : await counted(siteId)) {
      await bringUp(siteId, scored);
      stores.push(await scoring(siteId, scored, deps, isMeasured ? undefined : runId));
    }
    return async (tx) => {
      for (const store of stores) await store?.(tx);
    };
  },
});

/** After a member corrected something, the last run and point zero say something else. */
export async function rescore(siteId: string, deps: Deps) {
  for (const runId of await counted(siteId)) {
    await bringUp(siteId, runId);
    const store = await scoring(siteId, runId, deps);
    if (store) await db.transaction(store);
  }
}

/** The name of the error and where it was thrown; its message may hold what was stored. */
const notCounted = (error: unknown) =>
  console.error(`a result was not counted again: ${error instanceof Error ? [error.name, ...(error.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 5)].join("\n") : "error"}`);

/** Before a result is shown: counts it again when a member corrected something since. */
export async function freshen(siteId: string, deps: Deps) {
  const [found] = await db.select({ since: site.correctedAt }).from(site).where(eq(site.id, siteId));
  if (!found?.since) return;
  try {
    await rescore(siteId, deps);
  } catch (error) {
    // Every page of a site waits for this: one reading that fails must not take them all away. The stored result stands.
    notCounted(error);
    return;
  }
  // What was corrected while this counted stays marked.
  await db.update(site).set({ correctedAt: null }).where(and(eq(site.id, siteId), eq(site.correctedAt, found.since)));
}

/**
 * After an upgrade: every website whose result older rules counted is counted again from what is stored, and nothing is
 * asked of any provider. A second time finds nothing to do; one website that fails waits for the next start.
 */
export async function recountOld(deps: Deps) {
  for (const { siteId } of await db.selectDistinct({ siteId: runScore.siteId }).from(runScore).where(lt(runScore.rulesVersion, READING_VERSION))) {
    try {
      if ((await Promise.all((await counted(siteId)).map(isOld))).includes(true)) await rescore(siteId, deps);
    } catch (error) {
      notCounted(error);
    }
  }
}
