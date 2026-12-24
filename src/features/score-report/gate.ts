import type { Proposal } from "./proposals";
import { STAGES, type StagePoints } from "./rubric";
import { bottleneckOf } from "./score";

// The last look at a run: whole, or not whole and what is missing. That the texts of the app are in good language is
// checked by a test of the texts, not here.

/** The seven figures of a measurement. */
export const GATE_METRICS = ["brand_presence", "buying_presence", "share_of_voice", "own_cited", "facts_correct", "titles_fresh", "models_remember"] as const;
export type GateMetric = (typeof GATE_METRICS)[number];
/** Why a figure cannot exist here, which is no fault of the run. Too few answers is not among them. */
export const METRIC_EXCUSES = ["no_competitors", "no_statements", "nothing_cited", "no_such_questions", "not_supported"] as const;
export type MetricExcuse = (typeof METRIC_EXCUSES)[number];
export const GATE_REASONS = [
  ...STAGES.map((stage) => `stage_${stage}_verdict` as const), ...STAGES.map((stage) => `stage_${stage}_evidence` as const), "score", "bottleneck",
  ...GATE_METRICS.map((name) => `metric_${name}` as const), "facts", "sources", "tasks", "not_checked", "labels", "questions",
] as const;
export type GateReason = (typeof GATE_REASONS)[number];

export type GateInput = {
  stages: StagePoints[];
  metrics: Record<GateMetric, { of: number; at: Date | null; /** Country, language, platforms: what it was asked with. */ parameters: Record<string, unknown> | null; excuse: MetricExcuse | null }>;
  /** Answers that may be judged and those that were read: from them the table of facts is made. */
  answers: { valid: number; read: number };
  /** Websites the answers rest on, and those of them without a kind. Null: nobody counted them. */
  sources: { all: number; untyped: number } | null;
  tasks: Pick<Proposal, "stage" | "impact" | "effort" | "phase" | "reasons">[];
  /** What this run could not check; there is always something. */
  notChecked: string[];
  /** Everything the run claims, by its label of evidence. */
  claims: { evidence: string | null }[];
  questions: { approvedAt: Date | null; count: number } | null;
};

const LABELS = ["confirmed", "hypothesis", "needs_access"];
const isLabelled = ({ evidence }: { evidence: string | null }) => LABELS.includes(evidence ?? "");
/** The answers of assistants show some things that belong to no stage. */
const isWhole = ({ stage, impact, effort, phase, reasons }: GateInput["tasks"][number]) =>
  reasons.length > 0 && reasons.every((one) => isLabelled(one) && (one.evidence !== "confirmed" || (!!one.tool && !!one.measuredAt))) && (stage !== null || reasons.every((one) => one.stage === null)) && impact >= 1 && !!effort && !!phase;

/** What is missing of a run. Empty: it is whole. */
export function gateOf({ stages, metrics, answers, sources, tasks, notChecked, claims, questions }: GateInput): GateReason[] {
  const of = (stage: number) => stages.find((one) => one.stage === stage);
  const missing: Record<GateReason, boolean> = {} as Record<GateReason, boolean>;
  for (const stage of STAGES) {
    missing[`stage_${stage}_verdict`] = !of(stage)?.verdict;
    missing[`stage_${stage}_evidence`] = !of(stage)?.decided.length;
  }
  for (const name of GATE_METRICS) {
    const { of: count, at, parameters, excuse } = metrics[name];
    missing[`metric_${name}`] = !excuse && !(count > 0 && at && parameters && Object.keys(parameters).length);
  }
  Object.assign(missing, {
    score: STAGES.some((stage) => (of(stage)?.points ?? null) === null),
    bottleneck: bottleneckOf(stages).state === "unknown",
    facts: !answers.valid || answers.read < answers.valid,
    sources: !sources || sources.untyped > 0,
    tasks: !tasks.every(isWhole),
    not_checked: !notChecked.length,
    labels: !claims.every(isLabelled),
    questions: !questions?.approvedAt || !questions.count,
  } satisfies Partial<Record<GateReason, boolean>>);
  return GATE_REASONS.filter((reason) => missing[reason]);
}
