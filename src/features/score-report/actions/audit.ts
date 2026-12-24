"use server";

import { and, desc, eq, isNotNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { questionSet, site } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { alreadyMeasured, startRun } from "@/platform/runs/start-run";

/** Runs that cost money, for one member in an hour. */
const PAID_RUNS = 20;
const HOUR = 3_600_000;

/** Starts point zero with the newest approved questions. It is measured once for a site. */
export async function startAuditAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  const id = z.uuid().safeParse(siteId);
  if (!id.success) return { ok: false, error: "site_gone" };
  if (!allow(`site-read:${user.id}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
  const result = await withoutQueryValues(start(id.data));
  revalidatePath(`/sites/${id.data}`, "layout");
  return result.ok ? { ok: true } : result;
}

async function start(siteId: string): Promise<Result<{ runId: string }>> {
  const [[about], [set]] = await Promise.all([
    db.select({ confirmedAt: site.confirmedAt }).from(site).where(eq(site.id, siteId)),
    db.select({ id: questionSet.id }).from(questionSet).where(and(eq(questionSet.siteId, siteId), isNotNull(questionSet.approvedAt))).orderBy(desc(questionSet.version)).limit(1),
  ]);
  if (!about) return { ok: false, error: "site_gone" };
  if (!about.confirmedAt) return { ok: false, error: "profile_not_confirmed" };
  if (!set) return { ok: false, error: "questions_not_approved" };
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  return startRun(boss, { siteId, kind: "point_zero", questionSetId: set.id }, alreadyMeasured(siteId));
}
