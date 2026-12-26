import { eq } from "drizzle-orm";
import type { Tx } from "@/platform/db/client";
import { modelCall, run, runStep } from "@/platform/db/schema";
import { readingLimit } from "@/platform/runs/reading-limit";
import { JOBS, MORE_ROOM } from "./jobs";
import { type ListedModel, listModels, type Tariff } from "./models";
import type { buildRequest } from "./request";

/** Writing to the cache costs this many times the input, where the list does not say. */
const CACHE_WRITE = 1.25;

/** What the model may cost. A model the list lacks is looked for once more in a fresh one, before that is believed. */
export async function pricesOf(id: string): Promise<Tariff[] | "unreadable" | "gone"> {
  const find = (listed: ListedModel[]) => listed.find((one) => one.id === id)?.tariffs;
  const listed = await listModels();
  if (!listed) return "unreadable";
  const known = find(listed);
  if (known) return known;
  const fresh = await listModels({ now: true });
  return fresh ? (find(fresh) ?? "gone") : "unreadable";
}

const tariffFor = (prices: Tariff[], tokensIn: number) => prices.findLast(({ above }) => tokensIn > above) ?? prices[0];
/** What so many tokens cost at the dearest place when nothing comes from the cache, in US dollars. */
export function costFor(prices: Tariff[], tokensIn: number, tokensOut: number): number {
  const { in: usual, out } = tariffFor(prices, tokensIn);
  return (tokensIn * usual + tokensOut * out) / 1_000_000;
}

/** The most that so many tokens may cost, in US dollars: at the dearest place, with all of the input written to its cache. */
export function mostFor(prices: Tariff[], tokensIn: number, tokensOut: number): number {
  const { in: usual, out, cacheWrite } = tariffFor(prices, tokensIn);
  return (tokensIn * Math.max(usual, cacheWrite ?? usual * CACHE_WRITE) + tokensOut * out) / 1_000_000;
}

/** The most a request may cost: no token is shorter than a byte, and the answer ends at `max_tokens`. */
export const mostOf = (request: ReturnType<typeof buildRequest>, prices: Tariff[]) => mostFor(prices, Buffer.byteLength(JSON.stringify(request)), request.max_tokens);

/**
 * Whether a run may still spend `most`. Holds the run until the end of the transaction, so that two requests never take the
 * same money. `later`: only what is under way stands in the way, and it may turn out cheaper. `never`: not without a higher limit.
 */
export async function roomFor(tx: Tx, runId: string, most: number, prices: Tariff[]): Promise<"now" | "later" | "never"> {
  const [held] = await tx.select({ limit: run.readingLimit }).from(run).where(eq(run.id, runId)).for("update");
  const calls = await tx.select({ state: modelCall.state, job: modelCall.job, cost: modelCall.cost, reserved: modelCall.reserved, tokensIn: modelCall.tokensIn, tokensOut: modelCall.tokensOut }).from(modelCall).innerJoin(runStep, eq(runStep.id, modelCall.runStepId)).where(eq(runStep.runId, runId));
  const sum = (these: typeof calls) => these.reduce((all, { job, cost, reserved, tokensIn, tokensOut }) => {
    // A call made before money was reserved, whose cost nobody knows, counts as the dearest one of its job.
    const { input, maxTokens } = JOBS[job as keyof typeof JOBS];
    return all + Number(cost ?? reserved ?? mostFor(prices, tokensIn ?? input, tokensOut ?? maxTokens * MORE_ROOM));
  }, 0);
  const left = Number(held.limit ?? (await readingLimit(tx))) - sum(calls.filter(({ state }) => state !== "sending"));
  if (most > left) return "never";
  return most > left - sum(calls.filter(({ state }) => state === "sending")) ? "later" : "now";
}
