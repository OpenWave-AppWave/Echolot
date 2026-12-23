import { z } from "zod";
import type { Answer } from "./calls";

const PAGE = z.looseObject({ status_code: z.int().nullish() });

/**
 * What a visit under the name of a bot says. The provider comes from its own address, so a page that opens proves nothing
 * about the real bot: the best news is that no block was seen.
 */
export function readVisit(answer: Answer<"page_visit">): "blocked" | "no_block_seen" | "unknown" {
  const page = answer.state === "empty" ? undefined : PAGE.safeParse((answer.result[0] as { items?: unknown[] } | undefined)?.items?.[0]).data;
  if (page?.status_code == null || page.status_code >= 500) return "unknown";
  return [401, 403, 429].includes(page.status_code) ? "blocked" : "no_block_seen";
}
