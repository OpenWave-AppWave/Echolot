import { pageKey } from "@/lib/own-address";
import { loose } from "@/lib/text";
import type { Check } from "./checks";
import { ABOUT, CONTACT } from "./content/site-checks";

// What the app holds from elsewhere against what a run read. A finding that something is missing or broken does not stand
// against a stored reading that shows the opposite: it is not known then, with both readings named. Code by code, because
// "later" and "around the same days" mean different things.

type Store = "positions" | "search_console" | "inspection" | "ai_answers" | "bing" | "copilot" | "bots" | "sitemap" | "sitemap_read";
/** One stored sign of the website. `positions` also holds the readings that do not show it: the nearest one decides. */
export type Sighting = {
  store: Store; at: Date; url?: string; phrase?: string; rank?: number | null; inPack?: boolean; maps?: boolean;
  bot?: string; /** Of a visit of a bot: what it fetched. */ kind?: string; /** Of an inspection: when Google last came. */ crawled?: Date | null;
};
export type Seen = { host: string; /** When the run began to ask. */ from: Date; /** Null: it still goes on. */ until: Date | null; all: Sighting[] };

const DAY = 86_400_000;
/** How long before the run a sign still speaks of the same website, and how long after. */
export const BEFORE_MS = 28 * DAY;
export const AFTER_MS = 2 * DAY;
/** A bot that got a page so shortly before the run is let in, whatever its borrowed name got. */
const REAL_BEFORE_MS = 7 * DAY;
const isAround = ({ from, until }: Seen, at: Date) => at.getTime() >= from.getTime() - BEFORE_MS && at.getTime() <= (until ?? from).getTime() + AFTER_MS;
/** What the app saw on the website itself is overruled only by what came after; a refusal of a borrowed name also by a real visit just before. */
const isLater = ({ until }: Seen, at: Date | null | undefined) => !!until && !!at && at > until && at.getTime() <= until.getTime() + AFTER_MS;

const GOOGLE: Store[] = ["positions", "search_console", "inspection", "ai_answers"];
/** Signs that Google holds a page of the website. A listing in Maps is not the website. */
export const inGoogle = (seen: Seen) => seen.all.filter((one) => GOOGLE.includes(one.store) && !!one.url && !one.maps && isAround(seen, one.at));

/** The daily reading of a phrase nearest to the run, in Google's results. Null: it was not read then. */
export function nearest(seen: Seen | null | undefined, phrase: string): Sighting | null {
  if (!seen) return null;
  const all = seen.all.filter((one) => one.store === "positions" && !one.maps && !!one.phrase && loose(one.phrase) === loose(phrase) && isAround(seen, one.at));
  return all.sort((a, b) => Math.abs(a.at.getTime() - seen.from.getTime()) - Math.abs(b.at.getTime() - seen.from.getTime()))[0] ?? null;
}

/** Whether Bing or Copilot showed a page, or Bing's bot was served it, since Bing said it does not know or refuses it. */
export const inBingSince = (seen: Seen, address: string, since: Date) =>
  seen.all.filter((one) => (one.store === "bing" || one.store === "copilot" || (one.store === "bots" && one.bot?.toLowerCase() === "bingbot")) && one.at >= since && pageKey(one.url ?? "", seen.host) === pageKey(address, seen.host));

type Found = { by: Sighting[]; /** The pages, or the bots, the finding still stands on; none left: all of it is contradicted. */ left?: string[] };
type Rule = (check: Check<string>, seen: Seen) => Found;
const any = (by: Sighting[]): Found => ({ by });
/** Each page of the finding for itself: the others are as broken as before. */
const perPage = (wanted: (one: Sighting, seen: Seen) => boolean): Rule => ({ routes }, seen) => {
  const good = seen.all.filter((one) => !!one.url && wanted(one, seen));
  const hit = (route: string) => good.find((one) => pageKey(one.url!, seen.host) === pageKey(route, seen.host));
  return { by: routes.flatMap((route) => hit(route) ?? []), left: routes.filter((route) => !hit(route)) };
};
const opened = perPage((one, seen) => (one.store === "bots" && one.kind === "page" && isLater(seen, one.at)) || (one.store === "inspection" && isLater(seen, one.crawled)));
const listed = perPage((one, seen) => one.store === "sitemap" && isLater(seen, one.at));
const indexed = perPage((one, seen) => one.store === "inspection" && isLater(seen, one.crawled));

const RULES: Record<string, Rule> = {
  google_missing: (_, seen) => any(inGoogle(seen)),
  listing_missing: (_, seen) => any(seen.all.filter((one) => one.store === "positions" && (one.maps ? one.rank != null : !!one.inPack) && isAround(seen, one.at))),
  cited_gone: opened,
  page_status: opened,
  cited_unlisted: listed,
  sitemap_route_missing: listed,
  sitemap_missing: (_, seen) => any(seen.all.filter((one) => one.store === "sitemap_read" && isLater(seen, one.at))),
  noindex: indexed,
  wp_noindex_everywhere: (_, seen) => any(seen.all.filter((one) => one.store === "inspection" && isLater(seen, one.crawled))),
  // Each bot for itself: a firewall that lets one in may stop another.
  bot_refused: ({ details }, seen) => {
    const bots = (details.bots as string[] | undefined) ?? [];
    const hit = (bot: string) => seen.all.find((one) => one.store === "bots" && one.kind === "page" && one.bot === bot && isAround(seen, one.at) && one.at.getTime() >= seen.from.getTime() - REAL_BEFORE_MS);
    return { by: bots.flatMap((bot) => hit(bot) ?? []), left: bots.filter((bot) => !hit(bot)) };
  },
  robots_unreadable: (_, seen) => any(seen.all.filter((one) => one.store === "bots" && one.kind === "robots" && isLater(seen, one.at))),
  about_contact: ({ details }, seen) => {
    const missing = (details.pagesMissing as string[] | undefined) ?? [];
    const found = missing.map((one) => seen.all.find((sign) => !!sign.url && isAround(seen, sign.at) && (one === "about" ? ABOUT : CONTACT).test(URL.parse(sign.url)?.pathname ?? "")));
    return { by: found.flatMap((one) => one ?? []), left: missing.filter((_, i) => !found[i]) };
  },
};

/** Their signs are of the days of the run, so its reading was wrong. Those of the other rules came later, when the website may have been mended. */
const OF_THOSE_DAYS = ["google_missing", "listing_missing", "about_contact"];

/** Findings that name what they stand on in their details instead of pages. */
const NAMED_IN: Record<string, string> = { about_contact: "pagesMissing", bot_refused: "bots" };

/** How a sighting is kept in a check's details: the store, the moment and what it shows. */
export const lineOf = ({ store, at, url, phrase, bot }: Sighting) => `${store}|${at.toISOString()}|${[phrase, url ?? bot].filter(Boolean).join(" — ")}`;
export const SHOWN_SIGNS = 5;

/** The check as it stands next to what else is stored: with a sign of the opposite it is not known. */
export function unlessSeen<One extends Check<string>>(check: One, seen: Seen | null | undefined): One {
  const rule = RULES[check.code];
  if (!seen || !rule || (check.state !== "wrong" && check.state !== "maybe")) return check;
  const { by, left } = rule(check, seen);
  if (!by.length) return check;
  const contradicted = [...new Set(by.map(lineOf))].slice(0, SHOWN_SIGNS);
  const named = NAMED_IN[check.code];
  if (left?.length) return { ...check, ...(named ? { details: { ...check.details, [named]: left, contradicted } } : { routes: left, details: { ...check.details, contradicted } }) };
  return { ...check, state: "unknown", details: { ...check.details, contradicted, ...(OF_THOSE_DAYS.includes(check.code) && { misread: 1 }) } };
}
