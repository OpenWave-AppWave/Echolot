import { and, asc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";
import { type BingCopies, bingCopies } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { type BusinessType, OUTSIDE_KINDS, page, providerCall, run, siteLookalike, siteProbe, sourceDomain } from "@/platform/db/schema";
import type { Seen } from "../contradiction";
import type { Proof } from "../material";
import { seenBy } from "../sightings";
import type { PageFacts } from "../page-facts";
import type { ProbeFacts } from "../probe";
import type { HostType } from "./page-kind";
import type { Listed, Listing, readAds, readAnchors, readBroken, readDomains, readGap, readMentions, readNaming, readPages, readPhrases, readPlaces, readRank, readRanks, Result, Results, readSpam, readSummary, readTraffic, readTrend, readVideos } from "./reads";
import type { CitedFacts } from "./visits";
import type { Titles } from "./titles";
import { type Surroundings, usOf } from "./us";

/** One reading. `facts` is null when it was refused, and `problem` says why. No row at all is null: nobody asked, or nobody answered. */
export type Part<T> = { facts: T | null; isEmpty: boolean; problem: string | null; rawId: string | null; at: Date; /** It broke off before all was read. */ isPartial?: boolean; /** What was searched for. */ asked?: string } | null;
type Own = { host: string; address: string; kind: string | null; facts: PageFacts | null; rawId: string | null };
export type Listings = { listings: Listing[]; isWhole: boolean };
export type Category = { category: string | null; radius: number; city: string | null; isWhole: boolean; others: number; reviews: number[]; /** Not in a run that began before they were kept. */ ratings?: number[] };
export type { Listed, Listing, Result, Results };

/** What one run stored about the surroundings of the website, in the form the checks read. */
export type Outside = {
  us: Surroundings;
  businessType: BusinessType | null;
  /** The phrases that were to be read; null when nobody chose them yet. */
  phrases: { phrase: string; got: Part<Results> }[] | null;
  brand: Part<Results>;
  brandService: Part<Results>;
  site: Part<Results>;
  bing: Part<{ organic: Result[] }>;
  /** What was known of the copies Bing holds when the run ended. Null: Bing was not connected. */
  inBing: BingCopies | null;
  titles: Part<Titles>;
  cited: Part<CitedFacts>;
  /** Own pages that were visited, by the address that was asked for. */
  visits: { url: string; status: number | null; moved: boolean; /** One of the pages chosen for reading, which the stage about bots judges. */ isStudied: boolean; rawId: string | null }[];
  pages: Own[];
  own: Part<Listings>;
  named: Part<Listings>;
  category: Part<Category>;
  rank: Part<{ rank?: NonNullable<ReturnType<typeof readRank>> }>;
  ranked: Part<{ phrases: ReturnType<typeof readPhrases> }>;
  strongest: Part<{ pages: ReturnType<typeof readPages> }>;
  traffic: Part<{ sites: ReturnType<typeof readTraffic> }>;
  gaps: { host: string; got: NonNullable<Part<{ phrases: ReturnType<typeof readGap> }>> }[];
  summary: Part<NonNullable<ReturnType<typeof readSummary>>>;
  clean: Part<ReturnType<typeof readDomains>>;
  gained: Part<ReturnType<typeof readDomains> & { since: string }>;
  lost: Part<ReturnType<typeof readDomains> & { since: string }>;
  anchors: Part<{ anchors: ReturnType<typeof readAnchors> }>;
  ranks: Part<{ ranks: ReturnType<typeof readRanks> }>;
  spam: Part<{ spam: ReturnType<typeof readSpam> }>;
  places: Part<ReturnType<typeof readPlaces>>;
  broken: Part<{ pages: ReturnType<typeof readBroken> }>;
  /** Pages of others that write the name of the firm. */
  naming: Part<{ pages: ReturnType<typeof readNaming> }>;
  mentions: Part<NonNullable<ReturnType<typeof readMentions>>>;
  trend: Part<{ months: ReturnType<typeof readTrend> }>;
  films: { service: string; got: NonNullable<Part<{ films: ReturnType<typeof readVideos> }>> }[];
  firms: { id: string; name: string; host: string | null; listing: Part<{ listing: Listing }>; ads: Part<ReturnType<typeof readAds>>; links: Part<ReturnType<typeof readDomains> & { since: string }>; /** Whether at least one of its pages was read. */ hasPicture: boolean }[];
  types: Map<string, HostType>;
  /** Websites that a person said are another firm with our name. */
  strangers: Set<string>;
  seen?: Seen | null;
};

/** Null when the run asked nothing of this. */
export async function outsideOf(siteId: string, runId: string) {
  // Of the competitors' pages only whether they were read is said here: what stands on them may be megabytes.
  const facts = sql<Record<string, unknown>>`case when ${siteProbe.kind} = 'firm_page' then '{}'::jsonb else ${siteProbe.facts} end`;
  const rows = await db.select({ ...getTableColumns(siteProbe), facts, state: providerCall.state, endpoint: providerCall.endpoint, parameters: providerCall.parameters }).from(siteProbe).leftJoin(providerCall, eq(providerCall.id, siteProbe.callId)).where(and(eq(siteProbe.runId, runId), ne(siteProbe.kind, "firm_file"), inArray(siteProbe.kind, [...OUTSIDE_KINDS, "page"]))).orderBy(asc(siteProbe.at));
  if (rows.every(({ kind }) => kind === "page")) return null;
  const [ended] = await db.select({ finishedAt: run.finishedAt }).from(run).where(eq(run.id, runId));
  const about = <T>(row: (typeof rows)[number] | undefined): Part<T> => (row ? { facts: row.problem ? null : (row.facts as T), isEmpty: (row.facts as { state?: string }).state === "empty", problem: row.problem, rawId: row.rawResponseId, at: row.at, isPartial: row.state === "partial", asked: (row.parameters as { keyword?: string } | null)?.keyword } : null);
  const part = <T>(kind: string, address: string) => about<T>(rows.find((row) => row.kind === kind && row.address === address));
  const each = (kind: string, start: string) => rows.filter((row) => row.kind === kind && row.address.startsWith(start)).map((row) => [row.address.slice(start.length), row] as const);
  const phrases = part<{ phrases: string[] }>("google", "chosen")?.facts?.phrases ?? null;
  const [brand, brandService] = [part<Results>("google", "brand"), part<Results>("google", "brand_service")];
  const shown = [brand, brandService, ...rows.filter(({ kind }) => kind === "phrase").map((row) => about<Results>(row))].flatMap((got) => got?.facts?.organic ?? []);
  const placed = rows.flatMap(({ facts }) => ["maps", "panel", "listings"].flatMap((key) => (facts[key] as { host: string | null }[] | null | undefined) ?? [])).flatMap(({ host }) => host ?? []);
  const hosts = [...new Set([...shown.map(({ host }) => host), ...placed])];
  const [us, types, strangers, pages, inBing] = await Promise.all([
    usOf(siteId),
    hosts.length ? db.select({ host: sourceDomain.host, type: sourceDomain.type, typedBy: sourceDomain.typedBy }).from(sourceDomain).where(inArray(sourceDomain.host, hosts)) : [],
    db.select({ host: siteLookalike.value }).from(siteLookalike).where(and(eq(siteLookalike.siteId, siteId), eq(siteLookalike.kind, "host"))),
    db.select({ id: page.id, kind: page.kind }).from(page).where(eq(page.siteId, siteId)),
    // A run that ended keeps its result, whatever Bing or a person says later.
    bingCopies(siteId, ended?.finishedAt ?? new Date()),
  ]);
  const visits = rows.filter(({ kind, agent, address }) => agent === "browser" && (kind === "page" || (kind === "cited" && address !== "sitemap" && address !== "titles")));
  const askedOf = (row: (typeof rows)[number]) => (row.facts as Partial<ProbeFacts>).asked ?? row.address;
  const outside: Outside = {
    us,
    businessType: us.site.businessType,
    phrases: phrases?.map((phrase) => ({ phrase, got: part<Results>("phrase", phrase) })) ?? null,
    brand, brandService,
    site: part("google", "site"),
    bing: part("google", "bing"),
    inBing,
    titles: part("cited", "titles"),
    cited: part("cited", "sitemap"),
    visits: visits.map((row) => ({ url: askedOf(row), status: row.problem ? null : row.statusCode, moved: ((row.facts as Partial<ProbeFacts>).hops ?? []).length > 0, isStudied: row.kind === "page", rawId: row.rawResponseId })),
    pages: visits.flatMap((row) => {
      const facts = row.statusCode === 200 ? ((row.facts as Partial<ProbeFacts>).page ?? null) : null;
      return facts ? [{ host: us.site.host, address: askedOf(row), kind: pages.find(({ id }) => id === row.pageId)?.kind ?? null, facts, rawId: row.rawResponseId }] : [];
    }),
    own: part("listing", "own"),
    named: part("listing", "named"),
    category: part("listing", "category"),
    rank: part("labs", "rank"),
    ranked: part("labs", "phrases"),
    strongest: part("labs", "pages"),
    traffic: part("labs", "traffic"),
    gaps: each("labs", "gap ").map(([host, row]) => ({ host, got: about<{ phrases: ReturnType<typeof readGap> }>(row)! })),
    summary: part("links", "summary"),
    clean: part("links", "clean"),
    gained: part("links", "new"),
    lost: part("links", "lost"),
    anchors: part("links", "anchors"),
    ranks: part("links", "ranks"),
    spam: part("links", "spam"),
    places: part("links", "places"),
    broken: part("links", "broken"),
    naming: part("web", "pages"),
    mentions: part("web", "mentions"),
    trend: part("web", "trend"),
    films: each("web", "video ").map(([service, row]) => ({ service, got: about<{ films: ReturnType<typeof readVideos> }>(row)! })),
    firms: us.rivals.map(({ id, name, host, listingId }) => {
      const key = host ?? listingId;
      return { id, name, host, listing: part("firm", `listing ${key}`), ads: part("firm", `ads ${key}`), links: part("firm", `links ${key}`), hasPicture: rows.some((row) => row.kind === "firm_page" && row.firmId === id && row.statusCode === 200) };
    }),
    types: new Map(types.map(({ host, type, typedBy }) => [host, { type, typedBy }])),
    strangers: new Set(strangers.map(({ host }) => host)),
    seen: await seenBy(siteId, runId),
  };
  const proofs = new Map<string, Proof>(rows.flatMap((row) => {
    if (!row.rawResponseId) return [];
    return [[row.rawResponseId, row.endpoint ? { tool: row.endpoint, measuredAt: row.at, parameters: row.parameters ?? {} } : { tool: "read_website", measuredAt: row.at, parameters: { url: askedOf(row), status: row.statusCode, final: row.finalAddress, agent: row.agent } }]];
  }));
  for (const { address, reading } of inBing ?? []) if (reading?.rawResponseId) proofs.set(reading.rawResponseId, { tool: "bing_url_info", measuredAt: reading.readAt, parameters: { url: new URL(address, us.site.displayUrl).href } });
  return { outside, proofs };
}
