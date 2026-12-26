import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { AdminStep, Result } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { appSetting, run, runStep, site } from "@/platform/db/schema";
import { AT_LIMIT, LIMIT_RAISED } from "./steps";

/** What the questions of one run to language models may cost at most, in US dollars, until an admin says otherwise. */
export const DEFAULT_READING_LIMIT = 1;
/** An amount somebody typed. */
export const READING_LIMIT = z.number().min(0.01).max(1000);

/** The limit a run gets when it starts. */
export async function readingLimit(conn: Tx | typeof db = db): Promise<number> {
  const [saved] = await conn.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.name, "reading_limit"));
  return saved ? READING_LIMIT.parse(JSON.parse(saved.value)) : DEFAULT_READING_LIMIT;
}

/** Sets the limit for the runs that start from now on. One that has started keeps its own. */
export async function saveReadingLimit(step: AdminStep, limit: number): Promise<Result> {
  if (!READING_LIMIT.safeParse(limit).success) return { ok: false, error: "limit_out_of_range" };
  const values = { value: JSON.stringify(limit), updatedById: step.id, updatedAt: new Date() };
  await step.tx.insert(appSetting).values({ name: "reading_limit", ...values }).onConflictDoUpdate({ target: appSetting.name, set: values });
  return { ok: true };
}

/** Raises the limit of one run that stopped at it. The worker goes on by itself, and nothing that was paid for is paid again. */
export async function raiseReadingLimit({ tx }: AdminStep, { siteId, runId, limit }: { siteId: string; runId: string; limit: number }): Promise<Result> {
  // The order of locks as in the worker: site, run, step.
  await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("key share");
  const [found] = await tx.select({ limit: run.readingLimit }).from(run).where(and(eq(run.id, runId), eq(run.siteId, siteId))).for("update");
  if (!found) return { ok: false, error: "run_changed" };
  if (!READING_LIMIT.safeParse(limit).success || limit <= Number(found.limit)) return { ok: false, error: "limit_not_higher" };
  const stopped = await tx.update(runStep).set({ errorCode: LIMIT_RAISED }).where(and(eq(runStep.runId, runId), eq(runStep.status, "waiting"), eq(runStep.errorCode, AT_LIMIT))).returning({ id: runStep.id });
  if (!stopped.length) return { ok: false, error: "run_changed" };
  await tx.update(run).set({ readingLimit: String(limit) }).where(eq(run.id, runId));
  return { ok: true };
}
