import { and, desc, eq, isNotNull } from "drizzle-orm";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { questionSet, site } from "@/platform/db/schema";
import { queue } from "@/platform/runs/queue";
import { startRun } from "@/platform/runs/start-run";

const REASONS: Record<string, string> = {
  test_run_refused: "the test run works only locally, with ALLOW_TEST_RUNS=1",
  run_without_steps: "this run cannot start yet: it has no steps",
  run_under_way: "a run of this kind is already under way for this site",
  site_gone: "no such site",
};

/** Puts a trial run of a site in the worker's queue. Point zero and its cycles start in the app, never here. */
export async function measure(values: { site?: string; kind?: string }, refuse: (message: string) => number): Promise<number> {
  const address = siteAddress(values.site ?? "");
  if (!address) return refuse("invalid site address");
  const { kind } = values;
  if (kind !== "trial" && kind !== "test") return refuse("invalid kind");
  const [found] = await db.select({ id: site.id }).from(site).where(and(eq(site.host, address.host), eq(site.basePath, address.basePath)));
  if (!found) {
    console.error(REASONS.site_gone);
    return 2;
  }
  const [set] = kind === "trial" ? await db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, found.id), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1) : [];
  if (kind === "trial" && !set) {
    console.error("no approved questions: approve them on the page of the site first");
    return 2;
  }
  const boss = await queue().catch(() => null);
  if (!boss) {
    console.error("the queue does not answer: start the worker first");
    return 1;
  }
  try {
    const started = await startRun(boss, { siteId: found.id, kind, questionSetId: set?.id });
    if (started.ok) console.log(`${kind} run started: ${started.runId}`);
    else console.error(REASONS[started.error]);
    return started.ok ? 0 : 2;
  } finally {
    await boss.stop({ graceful: false });
  }
}
