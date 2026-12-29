import { z } from "zod";
import { isOwn, type Own, pageOf } from "@/lib/own-address";
import { PLACES_READ, type positionReading, type TopHosts } from "@/platform/db/schema";
import { siteAddress } from "@/lib/site-address";
import { type Answer, readSerp } from "@/platform/providers/dataforseo";
import { isOurListing, type Known, LISTING, listingUrl, mayBeOurs } from "./listing";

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
  const pages = PAGES.safeParse(answer.result[0]).data?.pages_count ?? 0;
  // Two fetched pages count only when the second held something; how far they reached is kept, and said instead of "outside 20".
  return absent(answer, rows.length, depth, inPack, pages >= BOTH_PAGES && depth > FIRST_PAGE);
}

/** Who stands in the same results: the best place of each website, and those that paid to be there. Null: the answer cannot be read. */
export function topOf(answer: Answer<"google_results">): Exclude<TopHosts, { unread: true }> | null {
  const { organic, paid } = readSerp(answer);
  if (organic.state === "unknown") return null;
  const best: Record<string, number> = {};
  for (const { url, rank_group: rank } of organic.state === "present" ? organic.items : []) {
    const host = siteAddress(url)?.host;
    if (host && rank <= PLACES_READ) best[host] = Math.min(rank, best[host] ?? rank);
  }
  return { organic: best, paid: [...new Set(paid.state === "present" ? paid.items.flatMap(({ domain, url }) => siteAddress(domain || url || "")?.host ?? []) : [])] };
}

/** The website is in none of the places that were read: a reading only when enough of them were. */
function absent(answer: Answer<"google_results" | "google_maps">, read: number, depth: number, inPack: boolean | null, isFar = false): Reading {
  if (answer.state === "partial") return gap("partial", depth);
  const total = answer.state === "done" ? (TOTAL.safeParse(answer.result[0]).data?.se_results_count ?? 0) : 0;
  if (depth < PLACES_READ && !isFar && !(total > 0 && total <= read)) return gap("cut_short", depth);
  return { rank: null, url: null, otherUrls: [], inPack, problem: null, depth };
}

const ON_MAP = LISTING.extend({ type: z.literal("maps_search"), rank_group: z.int().min(1) });
/**
 * The firms of a map in their order, without advertisements. `unread`: the best place of one that cannot be read and may be
 * the one looked for; infinite when all can.
 */
export function firmsOn(answer: Answer<"google_maps">) {
  const items = answer.state === "empty" ? [] : ((answer.result[0] as { items?: { type?: unknown; rank_group?: unknown }[] | null } | undefined)?.items ?? []);
  let unread = Infinity;
  const firms = items.filter((one) => one?.type === "maps_search").flatMap((item) => {
    const one = ON_MAP.safeParse(item).data;
    const url = one && listingUrl(one);
    if (url) return [{ ...one, url: kept(url), listing: one }];
    unread = Math.min(unread, Number.isInteger(item.rank_group) ? (item.rank_group as number) : 0);
    return [];
  });
  return { firms: firms.sort((a, b) => a.rank_group - b.rank_group), unread };
}

/**
 * Where the firm's listing stands in Google Maps; `url` opens the listing. A map that was read whole past its tenth firm says
 * how far the firm is not; a shorter one proves it only when Google had no more.
 */
export function readOnMap(answer: Answer<"google_maps">, known: Known): Reading {
  if (answer.state === "empty") return gap("empty");
  const { firms, unread } = firmsOn(answer);
  const depth = firms.at(-1)?.rank_group ?? 0;
  const [first, ...others] = firms.filter(({ listing }) => isOurListing(listing, known));
  const best = first?.rank_group ?? Infinity;
  if (unread <= PLACES_READ && unread < best) return gap("not_understood");
  if (best <= PLACES_READ) return { rank: first.rank_group, url: first.url, otherUrls: others.map(({ url }) => url), inPack: null, problem: null, depth };
  if (firms.some(({ listing, rank_group: rank }) => rank <= PLACES_READ && mayBeOurs(listing, known))) return gap("unsure_listing", depth);
  return absent(answer, firms.length, depth, null, answer.state === "done" && depth > FIRST_PAGE);
}
