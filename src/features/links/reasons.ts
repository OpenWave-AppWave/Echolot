import { isOwn, type Own, pageOf } from "@/lib/own-address";
import { siteAddress } from "@/lib/site-address";
import type { DropReason, PlaceCheck, PlaceReason, PlaceReasonCode, PlaceSeen, PlaceState } from "@/platform/db/schema";
import type { SourceType } from "@/platform/db/answer-kinds";

// Why the firm should be on a website, and which places come first. Only from what is stored; nothing here asks anybody.

/** Kinds of websites that take a firm in. A portfolio or a competitor does not. */
const TAKES: readonly SourceType[] = ["listing", "price_page", "ranking", "directory", "reviews", "guide", "forum"];
/** Search engines and assistants. They are no place where somebody adds a firm; a listing has its own page in the app. */
const ENGINES = /(?:^|\.)(?:google|bing|yahoo|duckduckgo|yandex|baidu|chatgpt|openai|perplexity|gemini|claude|anthropic)\.[a-z.]{2,6}$/;
const MOST_PAGES = 5;

export type Material = {
  own: Own;
  /** Websites of competitors and of firms that only look like ours. */
  notPlaces: string[];
  cited: { host: string; type: SourceType | null; answers: number; urls: string[] }[];
  /** All buying answers with a search that could be read. */
  asked: number;
  citedAt: string | null;
  rivals: { host: string; firms: number }[] | null;
  rivalsAt: string | null;
  press: { host: string; url: string; title: string | null; firms: number; at: string }[];
  mentions: { url: string; title: string | null }[] | null;
  mentionsAt: string | null;
  broken: { url: string; to: string }[] | null;
  brokenAt: string | null;
};

const CODES: PlaceReasonCode[] = ["dead", "mention", "cited", "press", "rivals"];
/** Every website that has a reason, with its reasons, the strongest first. A reading that is missing gives no reason and takes none away: see `kept`. */
export function placesIn({ own, notPlaces, ...from }: Material): Map<string, PlaceReason[]> {
  const found = new Map<string, PlaceReason[]>();
  const isPlace = (host: string) => !ENGINES.test(host) && !isOwn(host, own) && !notPlaces.some((one) => host === one || host.endsWith(`.${one}`));
  const add = (host: string | null | undefined, reason: PlaceReason) => {
    if (host && isPlace(host)) found.set(host, [...(found.get(host) ?? []), reason]);
  };
  const byHost = <T extends { url: string }>(rows: T[]) => [...Map.groupBy(rows.filter(({ url }) => URL.canParse(url)), ({ url }) => siteAddress(url)?.host ?? "")];
  for (const [host, pages] of byHost((from.broken ?? []).filter(({ to }) => isOwn(to, own)))) add(host, { code: "dead", pages: pages.slice(0, MOST_PAGES).map(({ url, to }) => ({ url, to })), at: from.brokenAt! });
  for (const [host, pages] of byHost(from.mentions ?? [])) add(host, { code: "mention", pages: pages.slice(0, MOST_PAGES).map(({ url, title }) => ({ url, title })), at: from.mentionsAt! });
  for (const { host, type, answers, urls } of from.cited) if (type && TAKES.includes(type) && answers > 0) add(host, { code: "cited", urls: urls.slice(0, MOST_PAGES), answers, of: from.asked, type, at: from.citedAt! });
  for (const { host, ...one } of from.press) if (one.firms > 1) add(host, { code: "press", ...one });
  for (const { host, firms } of from.rivals ?? []) if (firms > 1) add(host, { code: "rivals", firms, at: from.rivalsAt! });
  return new Map([...found].map(([host, reasons]) => [host, reasons.sort((a, b) => CODES.indexOf(a.code) - CODES.indexOf(b.code))]));
}

/** What the newest material could not say anything about stays as it was. */
export const kept = (before: PlaceReason[], now: PlaceReason[], silent: PlaceReasonCode[]) =>
  [...now, ...before.filter(({ code }) => silent.includes(code) && !now.some((one) => one.code === code))].sort((a, b) => CODES.indexOf(a.code) - CODES.indexOf(b.code));

export type Place = {
  host: string;
  reasons: PlaceReason[];
  state: PlaceState;
  isPaid: boolean;
  checked: PlaceCheck | null;
  dropReason?: DropReason | null;
};

const sameTo = (seen: PlaceSeen[], outcome: PlaceSeen["outcome"]) => seen.filter((one) => one.outcome === outcome);
/**
 * The reasons that hold after our own visits. The provider's database may be months old, so a dead link and a mention count
 * only once the app saw them itself; the other reasons say what assistants and competitors do.
 */
export function standing({ reasons, state, checked }: Pick<Place, "reasons" | "state" | "checked">): PlaceReason[] {
  const seen = checked?.pages ?? [];
  return reasons.flatMap((reason): PlaceReason[] => {
    if (reason.code === "dead") {
      const dead = new Set(sameTo(seen, "dead_link").map(({ url }) => url));
      const pages = reason.pages.filter(({ url }) => dead.has(url));
      return pages.length ? [{ ...reason, pages }] : [];
    }
    if (reason.code === "mention") {
      const naming = new Set(seen.flatMap((one) => (one.outcome === "no_link" && one.names ? [one.url] : [])));
      const pages = reason.pages.filter(({ url }) => naming.has(url));
      return pages.length ? [{ ...reason, pages }] : [];
    }
    // It links to us now too.
    return reason.code === "rivals" && state === "linked" ? [] : [reason];
  });
}

const strength = (reason: PlaceReason) => [CODES.indexOf(reason.code), reason.code === "cited" ? -reason.answers : reason.code === "press" || reason.code === "rivals" ? -reason.firms : -reason.pages.length] as const;
/** Open places at most on the list. */
export const MOST = 20;
/**
 * What a person sees: first what is open, the strongest reason first and at most twenty, then what somebody already took up.
 * `waiting`: open places that did not fit.
 */
export function chosen<T extends Place>(places: T[]): { open: (T & { standing: PlaceReason[] })[]; taken: (T & { standing: PlaceReason[] })[]; waiting: number } {
  const all = places.map((one) => ({ ...one, standing: standing(one) }));
  const open = all.filter(({ state, standing: reasons }) => state === "todo" && reasons.length > 0).sort((a, b) => {
    const [[codeA, sizeA], [codeB, sizeB]] = [strength(a.standing[0]), strength(b.standing[0])];
    return codeA - codeB || sizeA - sizeB || b.standing.length - a.standing.length || a.host.localeCompare(b.host);
  });
  const ORDER: PlaceState[] = ["gone", "sent", "linked", "dropped"];
  const taken = all.filter(({ state }) => state !== "todo").sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.host.localeCompare(b.host));
  return { open: open.slice(0, MOST), taken, waiting: Math.max(0, open.length - MOST) };
}

/** Pages to look at for a place: where the link was seen, where a person says it should be, what leads to a dead address, then the evidence. The first two need no reason: a link is watched as long as the place is there. */
const MOST_VISITS = 3;
export function pagesToSee({ reasons, pageUrl, checked }: { reasons: PlaceReason[]; pageUrl: string | null; checked: PlaceCheck | null }): string[] {
  const dead = (checked?.pages ?? []).flatMap((one) => (one.outcome === "dead_link" ? [one.url] : []));
  const all = [checked?.linkAt, pageUrl, ...dead, ...reasons.flatMap((reason) => (reason.code === "dead" || reason.code === "mention" ? reason.pages.map(({ url }) => url) : reason.code === "cited" ? reason.urls : reason.code === "press" ? [reason.url] : []))];
  // The first spelling stays: a visit is compared with the page that had the link.
  return [...Map.groupBy(all.flatMap((url) => (url && URL.canParse(url) ? [url] : [])), pageOf).values()].map(([url]) => url).slice(0, MOST_VISITS);
}
