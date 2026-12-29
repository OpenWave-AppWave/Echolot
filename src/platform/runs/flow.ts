import type { RunKind, RunStatus, SourceKind, StepStatus } from "@/platform/db/schema";
import { LIMIT_RAISED } from "./steps";

/** Runs that go on by themselves, often: they are not what happens to a site, so the overview does not follow them. */
export const ROUTINE: readonly RunKind[] = ["drift", "google", "bing", "positions", "listing", "keywords", "links", "article", "submission"];

/** The worker reports every 30 s; silent for longer than this, background work stands still. */
export const SILENT_AFTER_MS = 2 * 60_000;

/** The closed list of states: works, finished, waits, longer than usual, needs a person, not connected. */
export type FlowState = "live" | "done" | "waiting" | "late" | "attention" | "off";

/** `ended`: the run is over. `again`: it may be started once more; no trial and no point zero may once there is a point zero that did not fail; a cycle may while the measurement repeats itself. */
type RunFacts = { runId: string; runKind: RunKind; ended: boolean; again: boolean };
export type FlowRow = { id: string; state: FlowState } & (
  | { kind: "worker"; since: Date | null }
  | { kind: "source"; source: SourceKind; at: Date | null; code: string | null }
  | ({ kind: "run" } & RunFacts)
  | ({ kind: "step"; key: string; platform: string | null; done: number; total: number | null; code: string | null; /** Its provider waits for a person. */ paused: boolean; /** Its provider asked for time, or its limit was raised; it goes on by itself. */ held: boolean; /** It did not succeed, and the run is over for good: nobody can do anything about it. */ missed: boolean; /** Its last event. */ at: Date | null } & RunFacts)
  | { kind: "plan"; runKind: RunKind; at: Date }
);

export type FlowFacts = {
  workerSeenAt: Date | null;
  sources: { kind: SourceKind; state: "not_connected" | "connected" | "needs_attention" | "skipped"; lastSuccessAt: Date | null; lastErrorCode: string | null }[];
  /** The newest run of each kind, the newest first. */
  runs: { id: string; kind: RunKind; status: RunStatus; steps: FlowStepFacts[] }[];
  plans: { kind: RunKind; startsAt: Date }[];
  /** The measurement repeats itself, and paid readings are not stopped. */
  repeats: boolean;
};
type FlowStepFacts = { id: string; key: string; platform: string | null; status: StepStatus; done: number; total: number | null; usualGapMs: number | null; errorCode: string | null; startedAt: Date | null; lastEventAt: Date | null };

const SOURCE_STATE = { not_connected: "off", skipped: "off", connected: "done", needs_attention: "attention" } as const;

/** The app works for this site as long as its worker reports. The pulse of the page is this and nothing else. */
export const workerIsAlive = (seenAt: Date | null, now: Date) => seenAt !== null && now.getTime() - seenAt.getTime() < SILENT_AFTER_MS;

/**
 * What is true about a site right now, from stored records alone. The sentence, the list of sites and the map all read these
 * rows, so they cannot disagree. Everything that exists has a row; what no feature does yet has none.
 */
export function flowRows({ workerSeenAt, sources, runs, plans, repeats }: FlowFacts, now: Date): FlowRow[] {
  const alive = workerIsAlive(workerSeenAt, now);
  const rows: FlowRow[] = alive ? [] : [{ id: "worker", kind: "worker", state: "attention", since: workerSeenAt }];
  for (const { kind, state, lastSuccessAt, lastErrorCode } of sources) rows.push({ id: kind, kind: "source", source: kind, state: SOURCE_STATE[state], at: lastSuccessAt, code: lastErrorCode });
  const isMeasured = runs.some(({ kind, status }) => kind === "point_zero" && status !== "failed");
  for (const { id: runId, kind: runKind, status, steps } of runs) {
    const underWay = status === "queued" || status === "running" || status === "waiting";
    const about = { runId, runKind, ended: !underWay, again: !underWay && !(isMeasured && (runKind === "trial" || runKind === "point_zero")) && !(runKind === "cycle" && !repeats) };
    const isOver = !underWay && !about.again;
    const shown = steps
      // In a run that ended, a step nobody started waits for nothing: the row of the run says what happened.
      .filter((step) => underWay || step.status !== "queued" || step.startedAt)
      .map((step): FlowRow => {
        const at = step.lastEventAt ?? step.startedAt;
        return { id: step.id, kind: "step", state: isOver ? "done" : underWay || step.status === "done" ? stepState(step, at, alive, now) : "attention", ...about, paused: underWay && step.status === "waiting" && !held(step), held: held(step), missed: isOver && step.status !== "done", key: step.key, platform: step.platform, done: step.done, total: step.total, code: step.errorCode ?? (!underWay && step.status !== "done" ? "interrupted" : null), at };
      });
    const spoken = shown.some((row) => row.state === "live" || row.state === "late" || row.state === "attention" || (row.kind === "step" && row.held));
    if (!spoken && status !== "done" && !isOver) rows.push({ id: runId, kind: "run", state: !underWay ? "attention" : status === "running" && alive ? "live" : "waiting", ...about });
    rows.push(...shown);
  }
  for (const { kind, startsAt } of [...plans].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) rows.push({ id: `plan-${kind}`, kind: "plan", state: "waiting", runKind: kind, at: startsAt });
  return rows;
}

const held = ({ status, errorCode }: FlowStepFacts) => (status === "running" && errorCode !== null) || (status === "waiting" && errorCode === LIMIT_RAISED);

function stepState(step: FlowStepFacts, lastEvent: Date | null, alive: boolean, now: Date): FlowState {
  const { status, usualGapMs } = step;
  if (status === "done") return "done";
  // Its provider is paused, or the run is at its limit: it goes on only after somebody acts.
  if (status === "waiting" && !held(step)) return "attention";
  // A failed step can be repeated once the run has ended; until then nobody can do anything about it.
  if (status === "failed" || status === "queued" || held(step) || !alive) return "waiting";
  // Without an earlier run nobody knows what is usual.
  return usualGapMs !== null && lastEvent && now.getTime() - lastEvent.getTime() > 2 * usualGapMs ? "late" : "live";
}

/** The row the one sentence of a site speaks about: what stands still, what runs, what needs a person, what comes next. */
export function leadingRow(rows: FlowRow[]): FlowRow | null {
  const first = (test: (row: FlowRow) => boolean) => rows.find(test);
  return (
    first(({ kind }) => kind === "worker") ??
    first(({ state }) => state === "late") ??
    first(({ state }) => state === "live") ??
    first((row) => row.kind === "step" && row.held) ??
    first(({ kind, state }) => kind === "run" && state === "waiting") ??
    needsPerson(rows) ??
    first(({ kind }) => kind === "plan") ??
    null
  );
}

export const needsPerson = (rows: FlowRow[]) => rows.find(({ state }) => state === "attention") ?? null;

const URGENCY: FlowState[] = ["attention", "late", "live", "waiting", "done", "off"];
/** For the list: the smaller, the sooner somebody should look. */
export const mostUrgent = <T extends FlowRow>(rows: T[]): T | null => rows.toSorted((a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state))[0] ?? null;
export const urgency = (rows: FlowRow[]) => Math.min(...rows.map(({ state }) => URGENCY.indexOf(state)), URGENCY.length);

/** Changes when something the page says changes, also when only time passed: a minute of delay, the time left, a new day. */
export function flowSignature(rows: FlowRow[], now: Date, timeZone: string) {
  const minutes = (at: Date) => Math.floor((now.getTime() - at.getTime()) / 60_000);
  const time = (row: FlowRow) => {
    if (row.kind === "step") return row.state === "late" && row.at ? minutes(row.at) : null;
    if (row.kind === "plan") return [row.at, row.at <= now, minutes(row.at) < -60 ? Math.round(minutes(row.at) / 60) : minutes(row.at)];
    return row.kind === "source" ? row.at : row.kind === "worker" ? row.since : null;
  };
  return JSON.stringify([now.toLocaleDateString("en-CA", { timeZone }), rows.map((row) => [row.id, row.state, "done" in row ? [row.done, row.total] : null, "code" in row ? row.code : null, time(row)])]);
}
