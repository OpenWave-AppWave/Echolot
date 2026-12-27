import { and, asc, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { dayIn } from "@/lib/days";
import type { Compared, LevelsView, Milestone, Points, RoundDeps, Side } from "@/lib/comparison";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { enquiryCount, run, runScore, site } from "@/platform/db/schema";
import { type Measured, measuredRuns } from "./round-state";

const STAGES = [1, 2, 3, 4, 5] as const;
/** A stage with all its points is a level that is won. */
const WON = 3;
type Stage = { stage: number; points: number | null; missing: string[] };
type Scored = { runId: string; at: Date; isZero: boolean; score: number | null; rules: number; /** What it was counted from. */ bing: boolean; type: unknown; stages: Stage[] };
/** Whether a difference comes from the website: not from other rules, nor from a source that was connected in between. Only the first stage looks into Bing. */
const isAlike = (one: Scored, other: Scored, isFirst: boolean) => one.rules === other.rules && (!isFirst || one.bing === other.bing);

/** The newest score of point zero and of every repeated measurement, the oldest first. */
async function scoredRuns(siteId: string): Promise<Scored[]> {
  const rows = await db
    .selectDistinctOn([run.createdAt, run.id], { runId: run.id, at: run.createdAt, kind: run.kind, score: runScore.score, rules: runScore.rulesVersion, stages: runScore.stages, inputs: runScore.inputs })
    .from(runScore).innerJoin(run, eq(run.id, runScore.runId))
    .where(and(eq(run.siteId, siteId), inArray(run.kind, ["point_zero", "cycle"]), isEnded()))
    .orderBy(asc(run.createdAt), asc(run.id), desc(runScore.version));
  const all = rows.map(({ kind, stages, inputs, ...one }) => ({ ...one, isZero: kind === "point_zero", bing: inputs.bing === true, type: inputs.businessType ?? null, stages: stages as Stage[] }));
  const zero = all.findIndex(({ isZero }) => isZero);
  return zero < 0 ? [] : all.slice(zero);
}

const sideOf = (now: number | null, then: number | null, alike: boolean): Side | null => (now === null || then === null || !alike ? null : now > then ? "better" : now < then ? "worse" : "same");
/** One number in the newest measurement against point zero and the one before. */
function pointsOf(runs: Scored[], of: (one: Scored) => number | null, alike: (one: Scored, other: Scored) => boolean): Points {
  const [zero, newest] = [runs[0], runs.at(-1)!];
  const before = runs.length > 2 ? runs.at(-2)! : null;
  const previous = before && of(before);
  return { now: of(newest), zero: of(zero), previous, sinceZero: newest === zero ? null : sideOf(of(newest), of(zero), alike(newest, zero)), sincePrevious: before && sideOf(of(newest), previous, alike(newest, before)) };
}

/** The levels won and lost, the best score and the milestones. Null before point zero is scored. */
export async function levelsOf(siteId: string, deps: RoundDeps): Promise<LevelsView | null> {
  const [runs, [about], measured] = await Promise.all([scoredRuns(siteId), db.select({ zone: site.timeZone }).from(site).where(eq(site.id, siteId)), measuredRuns(siteId)]);
  if (!runs.length || !about) return null;
  const newest = runs.at(-1)!;
  const levels = STAGES.map((stage) => {
    const at = (one: Scored) => one.stages.find((other) => other.stage === stage);
    let won: Scored | null = null;
    let lost: { at: Date; why: string[] } | null = null;
    for (const one of runs) {
      const { points = null, missing = [] } = at(one) ?? {};
      if (points === null) continue;
      if (points === WON) [won, lost] = [one, null];
      else if (lost) lost = { at: lost.at, why: missing };
      else if (won && isAlike(won, one, stage === 1)) lost = { at: one.at, why: missing };
      else won = null;
    }
    const points = pointsOf(runs, (one) => at(one)?.points ?? null, (one, other) => isAlike(one, other, stage === 1));
    const isWon = points.now === WON;
    return { stage, ...points, isWon, lost, missing: isWon ? [] : (at(newest)?.missing ?? []).slice(0, 3) };
  });
  const isSame = (one: Scored, other: Scored) => isAlike(one, other, true) && one.type === other.type;
  // Points of other rules are not points of these.
  const [best] = runs.flatMap((one) => (one.score !== null && isSame(one, newest) ? [{ score: one.score, at: one.at }] : [])).sort((a, b) => b.score - a.score || a.at.getTime() - b.at.getTime());
  const found = await Promise.all([inAnswers(siteId, measured, deps), inPositions(siteId, about.zone, runs[0].at), enquiry(siteId, about.zone, runs[0].at)]);
  const isAllWon = (one: Scored) => STAGES.every((stage) => one.stages.some((other) => other.stage === stage && other.points === WON));
  const firstRun = (key: Milestone, holds: (one: Scored) => boolean) => runs.filter(holds).slice(0, 1).map((one) => ofRun(siteId, key, { id: one.runId, at: one.at, isZero: one.isZero }));
  return {
    levels,
    score: { ...pointsOf(runs, ({ score }) => score, isSame), best: best ?? null },
    milestones: [...found.flat(), ...firstRun("level", ({ stages }) => stages.some(({ points }) => points === WON)), ...firstRun("all_levels", isAllWon)].sort((a, b) => a.at.getTime() - b.at.getTime()),
  };
}

type Reached = LevelsView["milestones"][number];
const ofRun = (siteId: string, key: Milestone, { id, at, isZero }: Pick<Measured, "id" | "at" | "isZero">): Reached => ({ key, at, isFromStart: isZero, href: `/sites/${siteId}/runs/${id}` });

const hitsIn = (compared: Compared, metric: string) => (compared.state === "ok" ? compared.figures.filter((one) => one.metric === metric).map(({ now }) => now) : []);
const some = (metric: string) => (one: Compared) => hitsIn(one, metric).some(({ hits }) => hits > 0);
const IN_ANSWERS: [Milestone, (one: Compared) => boolean][] = [
  ["named", some("buying_presence")],
  ["cited", some("own_cited")],
  ["first_place", some("answers_first")],
  ["facts_correct", (one) => { const all = hitsIn(one, "facts_correct"); return all.some(({ of }) => of > 0) && all.every(({ hits, of }) => hits === of); }],
];
/** The first measurement whose answers show each. */
async function inAnswers(siteId: string, runs: Measured[], { compare }: RoundDeps): Promise<Reached[]> {
  const found = new Map<Milestone, Reached>();
  for (const one of runs) {
    if (found.size === IN_ANSWERS.length) break;
    const own = await compare(siteId, one.id, one.id);
    // Unless point zero was read, nobody knows what was so from the start.
    if (one.isZero && own.state !== "ok") return [];
    for (const [key, holds] of IN_ANSWERS) if (!found.has(key) && holds(own)) found.set(key, ofRun(siteId, key, one));
  }
  return [...found.values()];
}

/** The first day on which a phrase stood in the first three: the middle of seven readings within four weeks, as everywhere in the app. */
async function inPositions(siteId: string, zone: string, zeroAt: Date): Promise<Reached[]> {
  const { rows } = await db.execute<{ surface: "google" | "maps"; day: string; is_first: boolean }>(sql`
    select distinct on (surface) surface, day::text as day, nth = 7 as is_first from (
      select surface, day, count(*) filter (where rank <= 3) over last_seven as high, min(day) over last_seven as since, row_number() over (partition by followed_id, surface order by day) as nth
      from position_reading where site_id = ${siteId} and problem is null
      window last_seven as (partition by followed_id, surface order by day rows between 6 preceding and current row)
    ) as readings where nth >= 7 and high >= 4 and since > day - 28 order by surface, day, nth`);
  // The first seven readings of a phrase are what it is held against, so a place in them is no success.
  return rows.map(({ surface, day, is_first }) => ({ key: surface === "google" ? "phrase_top3" : "maps_top3", at: localInstant(day, "12:00", zone), isFromStart: is_first || day <= dayIn(zeroAt, zone), href: `/sites/${siteId}/google` }));
}

/** The first month in which a customer named an assistant, as a person typed it in. Only the month is known, so the one of point zero counts as before it. */
async function enquiry(siteId: string, zone: string, zeroAt: Date): Promise<Reached[]> {
  const [first] = await db.select({ month: enquiryCount.month }).from(enquiryCount).where(and(eq(enquiryCount.siteId, siteId), gt(enquiryCount.count, 0))).orderBy(asc(enquiryCount.month)).limit(1);
  return first ? [{ key: "ai_enquiry", at: localInstant(first.month, "12:00", zone), isFromStart: first.month <= dayIn(zeroAt, zone), href: `/sites/${siteId}/traffic` }] : [];
}
