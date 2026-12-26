"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { markCorrected } from "@/platform/db/corrected";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { startRun } from "@/platform/runs/start-run";
import { addLookalike, decide, type Decision, DECISION, DOMAIN, dropLookalike, LOOKALIKE, type Lookalike, rule, typeDomain } from "../analysis/decisions";
import { zeroStanding } from "../analysis/zero";

/** Runs that cost money, for one member in an hour. */
const PAID_RUNS = 20;
const CORRECTIONS = 600;
const HOUR = 3_600_000;

async function forSite(siteId: string, work: (site: string) => Promise<Result>): Promise<Result> {
  const site = z.uuid().safeParse(siteId);
  if (!site.success) return { ok: false, error: "site_gone" };
  const result = await withoutQueryValues(work(site.data));
  revalidatePath(`/sites/${site.data}`, "layout");
  return result;
}
/** A correction by a member: what was sent is checked, and each builds the pages of the site again, so there is a limit. */
const correct = <T,>(siteId: string, memberId: string, shape: z.ZodType<T>, sent: unknown, work: (site: string, given: T) => Promise<Result>) =>
  forSite(siteId, async (site) => {
    if (!allow(`answers-correct:${memberId}`, CORRECTIONS, HOUR)) return { ok: false, error: "too_many_attempts" };
    const given = shape.safeParse(sent);
    if (!given.success) return { ok: false, error: "input_invalid" };
    const result = await work(site, given.data);
    if (result.ok) await markCorrected(site);
    return result;
  });

/** A paid run, so a person starts it only so often. While point zero speaks from another model, only point zero may be read. */
const startReading = (siteId: string, memberId: string, zero: boolean) =>
  forSite(siteId, async (site) => {
    if (!allow(`site-read:${memberId}`, PAID_RUNS, HOUR)) return { ok: false, error: "too_many_attempts" };
    const { state, now } = await zeroStanding(site);
    if (!zero && state === "due") return { ok: false, error: "zero_reading_due" };
    if (zero && state !== "due" && state !== "partial") return { ok: false, error: "run_changed" };
    const boss = await queue().catch(() => null);
    if (!boss) return { ok: false, error: "queue_unavailable" };
    const result = await startRun(boss, { siteId: site, kind: "analysis", ...(zero && { parameters: { zero: now } }) });
    return result.ok ? { ok: true } : result;
  });

/** Reads the stored answers, and the website they are compared with. */
export async function readAnswersAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  return startReading(siteId, user.id, false);
}

/** Reads the answers of point zero with the current model, against the facts of that day. */
export async function readZeroAction(siteId: string): Promise<Result> {
  const { user } = await requireMember();
  return startReading(siteId, user.id, true);
}

export async function decideAction(siteId: string, decision: Decision): Promise<Result> {
  const { user } = await requireMember();
  return correct(siteId, user.id, DECISION, decision, (site, given) => decide(site, user.id, given));
}

export async function ruleAction(siteId: string, answerId: string, isUs: boolean | null): Promise<Result> {
  const { user } = await requireMember();
  return correct(siteId, user.id, z.object({ answerId: z.uuid(), isUs: z.boolean().nullable() }), { answerId, isUs }, (site, given) => rule(site, user.id, given.answerId, given.isUs));
}

export async function addLookalikeAction(siteId: string, lookalike: Lookalike): Promise<Result> {
  const { user } = await requireMember();
  return correct(siteId, user.id, LOOKALIKE, lookalike, (site, given) => addLookalike(site, user.id, given));
}

export async function dropLookalikeAction(siteId: string, lookalike: Lookalike): Promise<Result> {
  const { user } = await requireMember();
  return correct(siteId, user.id, LOOKALIKE, lookalike, dropLookalike);
}

export async function typeDomainAction(siteId: string, host: string, type: string): Promise<Result> {
  const { user } = await requireMember();
  return correct(siteId, user.id, DOMAIN, { host, type }, (site, given) => typeDomain(site, user.id, given));
}
