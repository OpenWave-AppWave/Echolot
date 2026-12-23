import type { QueueOptions } from "pg-boss";
import type { Tx } from "@/platform/db/client";
import type { RunKind } from "@/platform/db/schema";

export type StepContext = { siteId: string; runId: string; parameters: Record<string, unknown>; signal: AbortSignal };
/** Stores what a unit gave, in the transaction that also counts it, so the two exist together or not at all. */
export type StoreUnit = (tx: Tx) => Promise<void>;
export type StepDefinition = {
  /** Unique in its run, and the name of the step in the texts. */
  key: string;
  /** The assistant or engine it asks, where there is one. */
  platform?: string;
  /** While this provider is paused, the step waits. */
  provider?: string;
  /** The units of work by name. After a restart it must give the same names for the same run. */
  units(context: StepContext): Promise<string[]> | string[];
  /** Does one unit; it may be repeated when the worker dies before the result is stored. */
  run(unit: string, context: StepContext): Promise<StoreUnit | void>;
};
export type StepRegistry = Partial<Record<RunKind, StepDefinition[]>>;

/**
 * What a step throws when something outside fails. `retry`: it may pass by itself. `provider`: it will not until a person
 * acts (no balance, a revoked key), so the whole provider is paused. `final`: this step cannot be done.
 * The code is stored and shown as a text: a short name, never a message or an answer.
 */
export class StepError extends Error {
  constructor(
    readonly kind: "retry" | "provider" | "final",
    readonly code: string,
  ) {
    super(code);
    this.name = "StepError";
  }
}

export const queueOf = (kind: RunKind) => `run-${kind.replace("_", "-")}`;
export const DEAD_RUNS = "run-dead";

/** A killed worker is noticed by its missing heartbeat; the long expiry is there because a whole run is one job. */
export const RUN_QUEUE = { heartbeatSeconds: 30, expireInSeconds: 23 * 3600, retryLimit: 10, retryDelay: 5, retryBackoff: true, retryDelayMax: 300, deadLetter: DEAD_RUNS } satisfies QueueOptions & { deadLetter: string };
