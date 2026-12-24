import type { z } from "zod";
import type { Endpoint } from "./endpoint-parts";
import { OF_ANSWERS } from "./endpoints-ai";
import { OF_SEARCH } from "./endpoints-search";
import { OF_WEBSITES } from "./endpoints-site";

export { encodeQuestion, type Endpoint, type Family } from "./endpoint-parts";

// The closed list of what the app asks DataForSEO for. Each path and parameter was checked in the documentation named next
// to it on 2026-12-23. A feature that needs another one adds it here with a fixture (guards.test.ts asks for both).

export const ENDPOINTS = { ...OF_SEARCH, ...OF_ANSWERS, ...OF_WEBSITES } satisfies Record<string, Endpoint>;

export type EndpointName = keyof typeof ENDPOINTS;
type QueueName = { [K in EndpointName]: (typeof ENDPOINTS)[K] extends { queue: object } ? K : never }[EndpointName];
type AiName = { [K in EndpointName]: (typeof ENDPOINTS)[K] extends { answers: string } ? K : never }[EndpointName];

export const endpoint = (name: string): Endpoint => {
  const found = (ENDPOINTS as Record<string, Endpoint>)[name];
  if (!found) throw new Error(`no endpoint ${name}`);
  return found;
};

/** How often the asking step asks, which says how old an answer of another step may be. */
export type Rhythm = "daily" | "weekly" | "monthly";
/** `repeat` tells repetitions apart: three times the same question are three questions, 1, 2 and 3. */
export type Freshness<K extends EndpointName> = (K extends AiName ? never : { rhythm: Rhythm }) | { rhythm: "always_new"; repeat: number };
/** There is no default for how fresh: a silent one is how last week's answer gets compared with itself. */
export type Question<Names extends EndpointName = EndpointName> = { [K in Names]: { endpoint: K; params: z.input<(typeof ENDPOINTS)[K]["params"]> } & Freshness<K> }[Names];
export type QueueQuestion = Question<QueueName>;
