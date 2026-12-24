import { z } from "zod";
import { loose } from "@/lib/text";

const place = z.object({ country: z.string(), language: z.string(), locationCode: z.int(), city: z.string().nullable() });
export type Market = z.infer<typeof place>;

/** What the market step stores, one search after another; the order of the firms is computed from it whenever it is shown. */
export const COMPETITION = z.object({
  market: place,
  /** What is asked, fixed when the market step starts: a profile saved meanwhile does not mix two markets in one count. */
  asks: z.object({ brand: z.string().nullable(), queries: z.array(z.string()), countryCode: z.int() }),
  /** One for every search that answered. */
  searches: z.array(z.object({ query: z.string(), organic: z.array(z.object({ host: z.string(), rank: z.number() })), /** Null: the answer did not say whether there was a map. */ maps: z.array(z.object({ host: z.string().nullable(), name: z.string(), cid: z.string().nullable() })).nullable() })),
  /** Websites that stand for the same phrases. Null until it is read. */
  shared: z.array(z.object({ host: z.string(), phrases: z.number() })).nullable(),
});
export type Competition = z.infer<typeof COMPETITION>;

/** Places where firms are listed or sold, not firms that compete. The provider leaves out the biggest websites but does not say which. */
const PORTALS = new Set(
  `facebook instagram youtube linkedin tiktok pinterest twitter x threads reddit wikipedia wikimedia quora medium google bing yahoo apple amazon ebay etsy aliexpress temu allegro allegrolokalnie olx ceneo empik
  oferteo fixly oferia useme freelancer upwork fiverr clutch goodfirms sortlist themanifest panoramafirm pkt aleo cylex firmy biznesfinder baza-firm zumi targeo gowork pracuj indeed glassdoor absolvent znanylekarz
  booksy tripadvisor booking trustpilot yelp opineo homebook muratorplus otomoto otodom gumtree sprzedajemy wykop onet wp interia gazeta gov github behance dribbble justdial yellowpages thumbtack houzz angi treatwell`.split(/\s+/),
);
const SUFFIX = /\.(?:co|com|net|org|gov|edu)?\.?[a-z]{2,}$/;
export const isPortal = (host: string) => PORTALS.has(host.replace(SUFFIX, "").split(".").at(-1)!) || /(?:^|\.)gov\.[a-z]{2}$/.test(host);

export type Competitor = { host: string | null; name: string; cid: string | null; searches: number; asked: number; maps: number; /** Searches that said what is in the maps. */ mapsAsked: number; bestRank: number | null; phrases: number | null };
const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
const MOST = 5;

/** How the site itself may appear: a listing without a website is known by its name or number. */
export type Own = { host: string; names: string[]; cids: (string | null)[] };
/** Up to 5 firms seen in the results, each with the counts that are the reason. Nothing a model remembers can get here. */
export function competitorsOf({ searches, shared }: Competition, { host: ownHost, names, cids }: Own): Competitor[] {
  const ownNames = new Set(names.map(loose));
  const mapsAsked = searches.filter(({ maps }) => maps).length;
  const found = new Map<string, Competitor>();
  const own = (host: string) => host === ownHost || host.endsWith(`.${ownHost}`) || ownHost.endsWith(`.${host}`);
  const at = (from: string | null, name: string, cid: string | null) => {
    // A listing that leads to a profile on a portal is a firm without a website of its own.
    const host = from && cid && isPortal(bare(from)) ? null : from;
    if (!host && (cids.includes(cid) || ownNames.has(loose(name)))) return null;
    const id = host ? bare(host) : `cid:${cid}`;
    if (host ? own(bare(host)) || isPortal(bare(host)) : !cid) return null;
    if (!found.has(id)) found.set(id, { host: host && bare(host), name, cid, searches: 0, asked: searches.length, maps: 0, mapsAsked, bestRank: null, phrases: null });
    return found.get(id)!;
  };
  for (const { organic, maps } of searches) {
    const seen = new Set<Competitor>();
    for (const { host, rank } of organic) {
      const firm = at(host, bare(host), null);
      if (!firm) continue;
      seen.add(firm);
      firm.bestRank = Math.min(firm.bestRank ?? rank, rank);
    }
    for (const firm of seen) firm.searches++;
    const listed = new Set<Competitor>();
    for (const { host, name, cid } of maps ?? []) {
      const firm = at(host, name, cid);
      if (!firm) continue;
      if (firm.name === firm.host) firm.name = name;
      firm.cid ??= cid;
      listed.add(firm);
    }
    for (const firm of listed) firm.maps++;
  }
  for (const { host, phrases } of shared ?? []) {
    const firm = at(host, bare(host), null);
    if (firm) firm.phrases = phrases;
  }
  return [...found.values()]
    .sort((a, b) => b.searches + b.maps - (a.searches + a.maps) || (b.phrases ?? 0) - (a.phrases ?? 0) || (a.bestRank ?? 99) - (b.bestRank ?? 99))
    .slice(0, MOST);
}
