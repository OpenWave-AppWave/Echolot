import { z } from "zod";
import { storable } from "@/lib/storable";
import type { ModelCallState } from "@/platform/db/schema";
import type { Received } from "@/platform/providers/http";
import type { Model } from "./request";

/**
 * What a response means. `next`: `give` it on; `pause` everything until a person acts; `wait` and ask again; `again` once
 * more, for a cut answer with more room; `end` this question only. `evidence`: the body is an answer, good or not, and is
 * kept. An error is none and may quote the question.
 */
export type Verdict = { state: ModelCallState; code: string | null; next: "give" | "pause" | "wait" | "again" | "end"; retryAfterMs?: number | null; answer?: Answered; evidence?: boolean };
export type Answered = { content: string | null; id: string | null; model: string | null; provider: string | null; tokensIn: number | null; tokensOut: number | null; tokensReasoning: number | null; tokensCached: number | null; tokensCacheWrite: number | null; cost: number | null };

const text = z.string().max(300).nullish().catch(null);
const amount = z.number().nonnegative().nullish().catch(null);
const tokens = z.int32().nonnegative().nullish().catch(null);
const FAILURE = z.looseObject({ code: z.coerce.number().int().catch(0), metadata: z.looseObject({}).nullish().catch(null) });
const REPLY = z.looseObject({
  id: text,
  model: text,
  provider: text,
  error: FAILURE.nullish(),
  choices: z.array(z.looseObject({ finish_reason: z.string().nullish(), error: FAILURE.nullish(), message: z.looseObject({ content: z.string().nullish(), refusal: z.string().nullish() }).nullish() })).nullish(),
  usage: z.looseObject({ prompt_tokens: tokens, completion_tokens: tokens, cost: amount, prompt_tokens_details: z.looseObject({ cached_tokens: tokens, cache_write_tokens: tokens }).nullish().catch(null), completion_tokens_details: z.looseObject({ reasoning_tokens: tokens }).nullish().catch(null) }).nullish().catch(null),
});

/** Limits set by whoever owns the key: nothing passes until they are raised or start anew. */
const LIMITS: Record<string, string> = { openrouter_key_limit: "key_limit", openrouter_guardrail_budget: "guardrail_budget", openrouter_workspace_budget: "workspace_budget", openrouter_credits: "no_credits" };

function ofError(status: number, metadata: Record<string, unknown> | null | undefined, headers: Received["headers"], now: number): Verdict {
  const about = metadata ?? {};
  const pause = (code: string): Verdict => ({ state: "released", code, next: "pause" });
  const wait = (code: string, state: ModelCallState = "released"): Verdict => ({ state, code, next: "wait", retryAfterMs: retryAfter(headers["retry-after"], now) });
  const end = (code: string, state: ModelCallState = "released"): Verdict => ({ state, code, next: "end" });
  const limit = typeof about.limit_source === "string" ? about.limit_source : null;
  switch (status) {
    case 400:
      return end("request_refused");
    case 401:
      return pause("key_refused");
    case 402:
    case 403:
      if (limit === "openrouter_in_flight_budget") return wait("credits_in_flight");
      if (limit && Object.hasOwn(LIMITS, limit)) return pause(LIMITS[limit]);
      if (status === 402) return pause("no_credits");
      return "reasons" in about || "flagged_input" in about || about.error_type === "refusal" ? end("content_blocked") : pause("access_refused");
    case 404:
    case 503:
      return pause("no_private_provider");
    case 408:
    case 504:
    case 524:
      return end("outcome_unknown", "unknown");
    case 429:
      // The provider says that this question will never pass, however long one waits.
      return headers["x-should-retry"] === "false" ? end("rate_refused") : wait("too_many");
    case 502:
      return wait("provider_error", "failed");
    default:
      return end(status > 0 ? `status_${status}` : "not_understood", "failed");
  }
}

/** The header gives seconds or a date. */
function retryAfter(header: string | undefined, now: number): number | null {
  if (!header) return null;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** `room`: how many tokens the answer was allowed. */
export function judge({ httpStatus, headers, json }: Pick<Received, "httpStatus" | "headers" | "json">, asked: Pick<Model, "id" | "canonical">, room: number, now = Date.now()): Verdict {
  const reply = REPLY.safeParse(json).data;
  const success = httpStatus >= 200 && httpStatus < 300;
  if (!success) return ofError(httpStatus, reply?.error?.metadata, headers, now);
  if (!reply) return { state: "failed", code: "not_understood", next: "end", evidence: json !== null && !(json as { error?: unknown }).error };
  const [choice] = reply.choices ?? [];
  const { usage } = reply;
  const answer: Answered = {
    content: choice?.message?.content ?? null,
    id: reply.id ?? null,
    model: reply.model ?? null,
    provider: reply.provider ?? null,
    tokensIn: usage?.prompt_tokens ?? null,
    tokensOut: usage?.completion_tokens ?? null,
    tokensReasoning: usage?.completion_tokens_details?.reasoning_tokens ?? null,
    tokensCached: usage?.prompt_tokens_details?.cached_tokens ?? null,
    tokensCacheWrite: usage?.prompt_tokens_details?.cache_write_tokens ?? null,
    cost: usage?.cost ?? null,
  };
  const failed = (code: string, next: Verdict["next"]): Verdict => ({ state: "failed", code, next, answer, evidence: true });
  const error = reply.error ?? choice?.error;
  if (error || choice?.finish_reason === "error") {
    const inside = ofError(error?.code ?? 0, error?.metadata, headers, now);
    // The request was taken, so it may have been charged.
    return { ...inside, state: inside.state === "unknown" ? "unknown" : "failed", answer };
  }
  if (!choice) return failed("not_understood", "end");
  if (answer.model !== asked.id && answer.model !== asked.canonical) return failed("model_changed", "pause");
  // A model that spent all its room on reasoning may say that it simply stopped.
  if (choice.finish_reason === "length" || (!answer.content && !choice.message?.refusal && (answer.tokensOut ?? 0) >= room)) return failed("answer_cut", "again");
  if (choice.message?.refusal) return failed("model_refused", "again");
  if (choice.finish_reason === "content_filter") return failed("content_blocked", "end");
  return { state: "done", code: null, next: "give", answer, evidence: true };
}

/** The text as the demanded result, or null when it is not one. */
export function parseResult<T>(content: string | null, schema: z.ZodType<T>): { result: T } | null {
  try {
    const parsed = schema.safeParse(JSON.parse(content ?? "", storable));
    return parsed.success ? { result: parsed.data } : null;
  } catch {
    return null;
  }
}
