import type { QueueOptions } from "pg-boss";
import type { Tx } from "@/platform/db/client";
import type { RunKind } from "@/platform/db/schema";

export type StepContext = { siteId: string; runId: string; runStepId: string; parameters: Record<string, unknown>; signal: AbortSignal };
/**
 * Stores what a unit gave, in the transaction that also counts it, so the two exist together or not at all. `unusable`: it is
 * kept and not asked for again, but it is no result: it does not count as done, and the step ends as incomplete.
 */
export type StoreUnit = (tx: Tx) => Promise<void | "unusable">;
export type StepDefinition = {
  /** Unique in its run, and the name of the step in the texts. */
  key: string;
  /** The assistant or engine it asks, where there is one. */
  platform?: string;
  /** While this provider is paused, the step waits. */
  provider?: string;
  /** Steps whose results it uses, by key: it starts when they have ended, also when one of them failed. */
  needs?: string[];
  /** How many units are done side by side; one after another without it. */
  atOnce?: number;
  /** A unit that fails however often it is tried fails alone, and the others go on. Without it the step ends. */
  apart?: true;
  /** The units of work by name. After a restart it must give the same names for the same run. */
  units(context: StepContext): Promise<string[]> | string[];
  /** Orders units from a provider that answers later, many at once. Called with all that have no result each time the run is taken up. */
  order?(units: string[], context: StepContext): Promise<void>;
  /** Does one unit; it may be repeated when the worker dies before the result is stored. */
  run(unit: string, context: StepContext): Promise<StoreUnit | void>;
};
export type StepRegistry = Partial<Record<RunKind, StepDefinition[]>>;

/**
 * What a step throws when something outside fails. `retry`: it may pass by itself. `provider`: it will not until a person
 * acts (no balance, a revoked key), so the whole provider is paused. `later`: not ready yet, the run is looked at again and
 * holds no worker until then. `unit`: this unit failed, the others go on. `final`: this step cannot be done. `skip`, from
 * `units` only: this run has nothing to do here, and nobody can or has to change that.
 * The code is stored and shown as a text: a short name, never a message or an answer.
 */
export class StepError extends Error {
  constructor(
    readonly kind: "retry" | "provider" | "later" | "unit" | "final" | "skip",
    readonly code: string,
    /** Whose pause it is, when the one who throws has already stored it. */
    readonly provider?: string,
  ) {
    super(code);
    this.name = "StepError";
  }
}

/** The code of a step that spent what its run may spend on language models. It waits for an admin who raises the limit, not for its provider. */
export const AT_LIMIT = "reading_limit";
/** The same step once an admin has raised the limit, until the worker takes it up again. */
export const LIMIT_RAISED = "limit_raised";

export const queueOf = (kind: RunKind) => `run-${kind.replace("_", "-")}`;
export const DEAD_RUNS = "run-dead";

/** A killed worker is noticed by its missing heartbeat; the long expiry is there because a whole run is one job. */
export const RUN_QUEUE = { heartbeatSeconds: 30, expireInSeconds: 23 * 3600, retryLimit: 10, retryDelay: 5, retryBackoff: true, retryDelayMax: 300, deadLetter: DEAD_RUNS } satisfies QueueOptions & { deadLetter: string };
