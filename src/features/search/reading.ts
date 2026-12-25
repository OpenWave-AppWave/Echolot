import { z } from "zod";
import { isOwn, type Own, pageOf } from "@/lib/own-address";
import { PLACES_READ, type positionReading } from "@/platform/db/schema";
import { type Answer, readSerp } from "@/platform/providers/dataforseo";

type Row = typeof positionReading.$inferSelect;
export type Reading = Pick<Row, "rank" | "url" | "otherUrls" | "inPack" | "problem" | "depth">;

const TOTAL = z.looseObject({ se_results_count: z.number() });
/** A depth of 20 is two pages of results, and a page may hold fewer than ten that are not ads or boxes. */
const PAGES = z.looseObject({ pages_count: z.number() });
const BOTH_PAGES = 2;
const FIRST_PAGE = 10;
const LONGEST = 2000;
const kept = (url: string) => url.replaceAll("\0", "").slice(0, LONGEST).toWellFormed();
const gap = (problem: string, depth: number | null = null): Reading => ({ rank: null, url: null, otherUrls: null, inPack: null, problem, depth });

/**
 * Where the website stands in Google results. Absence is stored only for an answer that shows 20 places, both pages that hold
 * them, or all there are: anything shorter is a gap. `depth` is how far the absence is known.
 */
export function readPosition(answer: Answer<"google_results">, own: Own): Reading {
  if (answer.state === "empty") return gap("empty");
  const { organic, local_pack: pack } = readSerp(answer);
  const rows = organic.state === "present" ? organic.items : [];
  // A row that cannot be read may be the website that is looked for.
  if ((organic.state === "unknown" && answer.state === "done") || rows.some(({ rank_group: rank }) => !Number.isInteger(rank) || rank < 1)) return gap("not_understood");
  const depth = Math.max(0, ...rows.map(({ rank_group: rank }) => rank));
  const [first, ...others] = rows.filter(({ url }) => isOwn(url, own)).sort((a, b) => a.rank_group - b.rank_group);
  const inPack = pack.state === "unknown" ? null : pack.state === "present" && pack.items.some(({ url, domain }) => isOwn(url || domain || "", own));
  if (first && first.rank_group <= PLACES_READ) return { rank: first.rank_group, url: kept(first.url), otherUrls: [...new Set(others.filter(({ url }) => pageOf(url) !== pageOf(first.url)).map(({ url }) => kept(url)))], inPack, problem: null, depth };
  if (answer.state === "partial") return gap("partial", depth);
  const total = TOTAL.safeParse(answer.result[0]).data?.se_results_count ?? 0;
  const pages = PAGES.safeParse(answer.result[0]).data?.pages_count ?? 0;
  // Two fetched pages count only when the second held something; how far they reached is kept, and said instead of "outside 20".
  if (depth < PLACES_READ && !(pages >= BOTH_PAGES && depth > FIRST_PAGE) && !(total > 0 && total <= rows.length)) return gap("cut_short", depth);
  return { rank: null, url: null, otherUrls: [], inPack, problem: null, depth };
}
