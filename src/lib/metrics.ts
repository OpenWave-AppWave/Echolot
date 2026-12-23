/**
 * Every figure on a screen has an entry here, and its name and meaning in the messages under `metrics.<key>`. A test
 * keeps the two lists equal.
 */
export const METRICS = {
  /** What is left on the account, as the provider said it last. */
  provider_balance: { unit: "usd" },
  /** Sum of what the provider charged for each call. */
  provider_cost: { unit: "usd" },
  /** The same for one run. */
  provider_run_cost: { unit: "usd" },
  /** Calls that were made, with an answer or without. */
  provider_calls: { unit: "count" },
} as const satisfies Record<string, { unit: "usd" | "count" }>;

/** An amount as its provider charges it: a single call may cost a fraction of a cent. */
export const usd = { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 } as const;
