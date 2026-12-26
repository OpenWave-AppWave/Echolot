import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { estimateOf } from "@/features/answers/server";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { questionSet, run, site } from "@/platform/db/schema";
import { queue } from "@/platform/runs/queue";
import { alreadyMeasured, startRun } from "@/platform/runs/start-run";

const REASONS: Record<string, string> = {
  test_run_refused: "the test run works only locally, with ALLOW_TEST_RUNS=1",
  run_without_steps: "this run cannot start yet: it has no steps",
  run_under_way: "a run of this kind is already under way for this site",
  site_gone: "no such site",
  already_measured: "point zero of this site is measured or under way: nothing is tried out after it",
};

/**
 * Puts a trial run or a cycle of a site in the worker's queue. A cycle asks the questions of point zero again, with paid
 * calls, and only stores the answers. Point zero starts in the app, never here.
 */
export async function measure(values: { site?: string; kind?: string }, refuse: (message: string) => number): Promise<number> {
  const address = siteAddress(values.site ?? "");
  if (!address) return refuse("invalid site address");
  const { kind } = values;
  if (kind !== "trial" && kind !== "cycle" && kind !== "test") return refuse("invalid kind");
  const [found] = await db.select({ id: site.id }).from(site).where(and(eq(site.host, address.host), eq(site.basePath, address.basePath)));
  if (!found) {
    console.error(REASONS.site_gone);
    return 2;
  }
  let questionSetId: string | null | undefined;
  if (kind === "trial") {
    const [set] = await db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, found.id), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1);
    if (!set) {
      console.error("no approved questions: approve them on the page of the site first");
      return 2;
    }
    questionSetId = set.id;
  }
  if (kind === "cycle") {
    // The same questions as at point zero, or the two cannot be compared.
    const [zero] = await db.select({ questionSetId: run.questionSetId }).from(run).where(and(eq(run.siteId, found.id), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"]))).orderBy(desc(run.createdAt)).limit(1);
    if (!zero?.questionSetId) {
      console.error("no point zero of this site has ended: measure it in the app first");
      return 2;
    }
    questionSetId = zero.questionSetId;
  }
  if (kind === "trial") {
    const estimate = await estimateOf({ siteId: found.id, kind });
    if (estimate && estimate.usd !== null) console.log(`language model: about ${estimate.usd.toFixed(4)} USD for ${estimate.answers} answers${estimate.isGuess ? ", a first guess" : ""}; ${estimate.usd > estimate.limit ? "above the limit, so the run will stop" : "the run stops"} at ${estimate.limit} USD`);
    else console.log("language model: no data about the cost");
  }
  const boss = await queue().catch(() => null);
  if (!boss) {
    console.error("the queue does not answer: start the worker first");
    return 1;
  }
  try {
    const started = await startRun(boss, { siteId: found.id, kind, questionSetId }, kind === "trial" ? alreadyMeasured(found.id) : undefined);
    if (started.ok) console.log(`${kind} run started: ${started.runId}`);
    else console.error(REASONS[started.error]);
    return started.ok ? 0 : 2;
  } finally {
    await boss.stop({ graceful: false });
  }
}
