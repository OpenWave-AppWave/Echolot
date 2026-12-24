import { z } from "zod";
import { problemOf } from "@/lib/html";
import type { Answer } from "./calls";

const text = z.string().nullish().catch(null);
const PAGE = z.looseObject({
  status_code: z.int().nullish(),
  meta: z.looseObject({ title: text, canonical: text, htags: z.record(z.string(), z.array(z.string())).nullish().catch(null), content: z.looseObject({ plain_text_word_count: z.number().nullish() }).nullish().catch(null) }).nullish(),
});
const HEADINGS = 100;

/** What a page says about itself in the eyes of the provider. A problem: nothing of it may be compared. */
export function readPage(answer: Answer<"page_visit">) {
  const { status_code: status = null, meta } = (answer.state === "empty" ? undefined : PAGE.safeParse((answer.result[0] as { items?: unknown[] } | undefined)?.items?.[0]).data) ?? {};
  const words = meta?.content?.plain_text_word_count ?? null;
  const headings = Object.entries(meta?.htags ?? {}).filter(([name]) => /^h[1-3]$/i.test(name)).flatMap(([, texts]) => texts.map((one) => one.replace(/\s+/g, " ").trim().slice(0, 300).toWellFormed()));
  return { status, problem: status === null ? "page_broken" : problemOf(status, meta?.title ?? "", words ?? 0), title: meta?.title?.trim() || null, canonical: meta?.canonical || null, words, headings: headings.filter(Boolean).slice(0, HEADINGS) };
}

/**
 * What a visit under the name of a bot says. The provider comes from its own address, so a page that opens proves nothing
 * about the real bot: the best news is that no block was seen.
 */
export function readVisit(answer: Answer<"page_visit">): "blocked" | "no_block_seen" | "unknown" {
  const { status, problem } = readPage(answer);
  if (status === null) return "unknown";
  // Firewalls also answer with 406 or 503. Whether a browser gets the same is for the caller to compare.
  return problem !== "reader_refused" && status >= 200 && status < 400 ? "no_block_seen" : "blocked";
}
