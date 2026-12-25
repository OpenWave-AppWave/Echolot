import type { JudgedRun } from "@/features/site-audit/server";
import { type Stage, type StagePoints, STAGES } from "./rubric";

const WEIGHTS: Record<Stage, number> = { 1: 20, 2: 25, 3: 20, 4: 15, 5: 20 };
/** Who sells where people live is chosen from the map and by reviews. */
const LOCAL: Record<Stage, number> = { ...WEIGHTS, 2: 30, 4: 10 };
export const weightsFor = (type: JudgedRun["businessType"]) => (type === "local_service" ? LOCAL : WEIGHTS);

/** From 0 to 100. Null while a stage has no points: a sum of the others would jump when the missing one is read. */
export function scoreOf(stages: StagePoints[], type: JudgedRun["businessType"]): number | null {
  const weights = weightsFor(type);
  let sum = 0;
  for (const { stage, points } of stages) {
    if (points === null) return null;
    sum += points * weights[stage];
  }
  return Math.round(sum / 3);
}

/** Without the current page in an index, or without its content, work on understanding and citation changes nothing. */
export const isFunnelShut = (stages: StagePoints[]) => stages.some(({ stage, points }) => (stage === 1 || stage === 3) && points === 0);
/** Whether work on this stage has to wait until the funnel is open. */
export const isHeldBack = (stage: number | null, stages: StagePoints[]) => stage !== null && stage > 3 && isFunnelShut(stages);

/** `none`: every stage has its three points. `unknown`: a stage nobody read may be lower. */
export type Bottleneck =
  | { state: "none" }
  | { state: "unknown"; unread: Stage[] }
  | { state: "known"; stage: Stage; points: 0 | 1 | 2; /** Its own word is "works", so it is the weakest and stops nothing. */ isWeakest: boolean; /** Nothing wrong was seen: what is missing shows only to somebody with access. */ needsAccess: boolean; /** The same, or nobody has looked yet. */ isUnseen: boolean; /** It shuts the funnel: stages 4 and 5 wait. */ holdsLater: boolean; /** What the sentence names: what keeps the stage from its points, or what nobody could look at. */ because: string | null };

/** The lowest stage, counted from the top. */
export function bottleneckOf(stages: StagePoints[]): Bottleneck {
  const unread = STAGES.filter((stage) => (stages.find((one) => one.stage === stage)?.points ?? null) === null);
  const lowest = Math.min(...stages.flatMap(({ points }) => points ?? []));
  const found = stages.find(({ points }) => points === lowest);
  // Nothing is lower than 0, so one with nothing unread above it is the bottleneck whatever the others show.
  if (unread.length && (lowest !== 0 || unread.some((stage) => stage < found!.stage))) return { state: "unknown", unread };
  if (!found || found.points === null || found.points === 3) return { state: "none" };
  return { state: "known", stage: found.stage, points: found.points, isWeakest: found.verdict === "works", needsAccess: found.verdict === "needs_access", isUnseen: !found.missing.length && found.unread.length > 0, holdsLater: isFunnelShut([found]), because: found.missing[0] ?? found.unread[0] ?? null };
}
