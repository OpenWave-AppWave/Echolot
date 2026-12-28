import { z } from "zod";

// What the lists of endpoints are written with.

/**
 * The provider decodes `%xx` and turns `+` into a space, so both are sent encoded. The question that comes back is compared
 * with the one asked.
 */
export const encodeQuestion = (text: string) => text.replaceAll("%", "%25").replaceAll("+", "%2B");

export const question = z.string().trim().min(1).refine((text) => encodeQuestion(text).length <= 700);
export const place = { location_code: z.int().positive(), language_code: z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/) };
export const device = z.enum(["desktop", "mobile"]);
/** A bare host. Whether the site has to do with it is checked before the call. */
export const host = z.string().min(1).max(253);
export const country = z.string().regex(/^[A-Z]{2}$/);
/** Lists of phrases are kept to what each part of the provider takes; it returns them in lowercase. */
export const phrases = (most: number, longest: number) => z.array(z.string().trim().min(1).max(longest)).min(1).max(most);
export const google = "https://docs.dataforseo.com/v3/serp/google";

/** The products of the provider; each has its own lists of tasks. */
export type Family = "serp" | "ai_optimization" | "dataforseo_labs" | "on_page" | "domain_analytics" | "business_data" | "keywords_data" | "backlinks" | "content_analysis" | "appendix";

export type Endpoint = {
  doc: string;
  family: Family;
  /** An immediate call; `{x}` is taken from the parameters and stays out of the body. */
  live?: { path: string; method: "GET" | "POST" };
  /** An order that waits in the provider's queue, half the price. */
  queue?: { post: string; ready: string; get: string };
  params: z.ZodObject;
  /** What proves the place of an answer: the result itself, only our own parameters coming back, or nothing. */
  confirms: "result" | "echo" | "none";
  /** The answer of an assistant changes every time: a stored one is never given. `model` and `assistant` are not the same thing. */
  answers?: "model" | "assistant";
  /** A list kept for a day; it is free and belongs to no site. */
  list?: boolean;
  /** Its `keyword` is decoded by the provider, so it is sent encoded. */
  encoded?: boolean;
  /** Fields that name or show people. They are taken out of an answer before it is stored. */
  drops?: string[];
  /** Parameters that hold the address of a website. */
  websites?: string[];
  /** Its `id` is the task of a crawl, which has to be one of this site. */
  ofCrawl?: boolean;
  /** Another list says first whether the question can be asked at all, so that a refusal is not paid. */
  supported?: (params: Record<string, unknown>) => { list: { endpoint: "mentions_places" | "ai_volume_places"; params: Record<string, never> }; allows: (rows: unknown[]) => boolean };
};
