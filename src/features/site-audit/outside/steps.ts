import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { linksOf, visibleText } from "@/lib/html";
import { isOwn, pageOf } from "@/lib/own-address";
import { accessOf, parseRobots, robotsState } from "@/lib/robots";
import { chooseRoutes, isAside, kindOf } from "@/lib/routes";
import { siteAddress } from "@/lib/site-address";
import { sitemapOf } from "@/lib/sitemap";
import { storable } from "@/lib/storable";
import { wordCount } from "@/lib/text";
import { db, type Tx } from "@/platform/db/client";
import { answer, answerSource, type ProbeKind, rawResponse, run, siteChange, siteProbe, sourceDomain } from "@/platform/db/schema";
import { ROBOT_NAME } from "@/platform/net/read-website";
import { type OwnReading, packedAnswer, readSitemap, SITEMAP_BYTES, visit } from "@/platform/net/visit-website";
import { type Answer, askNow, placesOf, type Question } from "@/platform/providers/dataforseo";
import { readRaw } from "@/platform/providers/raw-answer";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { AGENTS } from "../agents";
import { factsOf, type ProbeFacts } from "../probe";
import { isHere, isOurs, isSameCity, mainListing } from "./contacts";
import { cut, type Listing, readAds, readAnchors, readBing, readDomains, readGap, readListings, readMentions, readPages, readPhrases, readPlaces, readRank, readRanks, readResults, readSpam, readSummary, readTraffic, readTrend, readVideos, type Results } from "./reads";
import { compareTitle, type Said, type Titles } from "./titles";
import { type Rival, usOf } from "./us";

/** What other features know. The worker joins them: a feature reads no other. */
export type Joined = {
  buyingPhrases: (siteId: string) => Promise<string[]>;
  typeHost: (host: string, pages: { url: string; title: string | null }[], context: Pick<StepContext, "siteId" | "runStepId" | "signal">) => Promise<StoreUnit | void>;
};

const DAY = 24 * 3600 * 1000;
const MB = 1024 * 1024;
const split = (unit: string) => [unit.slice(0, unit.indexOf(" ")), unit.slice(unit.indexOf(" ") + 1)];
const nameOf = (host: string) => host.replace(/:\d+$/, "");
const probes = (runId: string, ...kinds: ProbeKind[]) => db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), inArray(siteProbe.kind, kinds))).orderBy(asc(siteProbe.at));
const firmKey = ({ host, listingId }: Rival) => host ?? listingId!;

type About = { kind: ProbeKind; address: string; firmId?: string };
/** `found`: the provider knows something. `empty`: it knows nothing, which is no zero. */
const keep = ({ siteId, runId }: StepContext, about: About, got: Answer | null, facts: Record<string, unknown>): StoreUnit => async (tx) =>
  void (await tx.insert(siteProbe).values({ siteId, runId, ...about, facts: JSON.parse(JSON.stringify({ state: got?.state === "empty" ? "empty" : "found", ...facts }), storable), rawResponseId: got?.rawResponseId, callId: got?.callId, at: got?.readAt ?? new Date() }));
/** A part of the provider that this account has not bought, or that knows no such market, is a result: it is said, and the run goes on. */
async function orInactive(context: StepContext, about: About, work: () => Promise<StoreUnit>): Promise<StoreUnit> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof StepError) || error.kind !== "unit" || !["module_inactive", "not_supported"].includes(error.code)) throw error;
    return async (tx) => void (await tx.insert(siteProbe).values({ siteId: context.siteId, runId: context.runId, ...about, problem: error.code, at: new Date() }));
  }
}
const countryOf = async (country: string, signal: AbortSignal) => {
  const found = await placesOf(country, signal);
  if (!found) throw new StepError("final", "not_supported");
  return found.code;
};

/** What the search engines show: for the name, for the website, and for what people type when they want to buy. */
const readGoogle = ({ buyingPhrases }: Joined): StepDefinition => ({
  key: "read_google",
  provider: "dataforseo",
  atOnce: 4,
  apart: true,
  async units(context) {
    const [chosen] = (await probes(context.runId, "google")).filter(({ address }) => address === "chosen");
    let phrases = (chosen?.facts as { phrases?: string[] } | undefined)?.phrases;
    if (!phrases) {
      phrases = await buyingPhrases(context.siteId);
      // Written down at once: after a restart, and when a phrase cannot be read, the choice is still known.
      await db.transaction(keep(context, { kind: "google", address: "chosen" }, null, { phrases }));
    }
    return ["brand", "brand_service", "site", "bing", ...phrases.map((one) => `phrase ${one}`)];
  },
  async run(unit, context) {
    const { siteId, runStepId, signal } = context;
    const us = await usOf(siteId);
    const place = { location_code: us.site.locationCode ?? (await countryOf(us.country, signal)), language_code: us.language };
    const asker = { siteId, runStepId, unit, signal };
    if (unit === "bing") {
      const got = await askNow({ endpoint: "bing_results", params: { keyword: us.brand, ...place, device: "desktop", depth: 10 }, rhythm: "monthly" }, asker);
      return keep(context, { kind: "google", address: unit }, got, readBing(got));
    }
    if (unit.startsWith("phrase ")) {
      const [, keyword] = split(unit);
      const got = await askNow({ endpoint: "google_results", params: { keyword, ...place, device: "mobile", depth: 20, load_async_ai_overview: true, people_also_ask_click_depth: 2 }, rhythm: "monthly" }, asker);
      return keep(context, { kind: "phrase", address: keyword }, got, readResults(got));
    }
    const keyword = unit === "site" ? `site:${us.site.host}${us.site.basePath}` : unit === "brand" ? us.brand : [us.brand, us.site.services[0]].filter(Boolean).join(" ");
    const got = await askNow({ endpoint: "google_results", params: { keyword, ...place, device: "desktop", depth: unit === "site" ? 30 : 10, load_async_ai_overview: false }, rhythm: "monthly" }, asker);
    return keep(context, { kind: "google", address: unit }, got, readResults(got));
  },
});

/** The Monday four weeks before this one, so that two runs of one week ask the same question and pay once. */
export function monthBefore(at: Date) {
  const day = Math.floor(at.getTime() / DAY);
  return new Date((day - ((day + 3) % 7) - 28) * DAY).toISOString().slice(0, 10);
}
const linkRows = (): Omit<Question<"links_domains">["params"], "target"> => ({ limit: 1000, order_by: ["rank,desc"], backlinks_filters: ["dofollow", "=", true], rank_scale: "one_hundred" });

/** What the provider's databases say about positions and links. All of it is an estimate. */
const readPosition: StepDefinition = {
  key: "read_position",
  provider: "dataforseo",
  atOnce: 3,
  apart: true,
  async units({ siteId }) {
    const hosts = (await usOf(siteId)).rivals.flatMap(({ host }) => (host ? [host] : []));
    return ["labs rank", "labs phrases", "labs pages", "labs traffic", ...hosts.map((host) => `labs gap ${host}`), "links summary", "links clean", "links new", "links lost", "links anchors", "links ranks", "links spam", ...(hosts.length > 1 ? ["links places"] : [])];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [us, [{ createdAt }]] = await Promise.all([usOf(siteId), db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId))]);
    const [kind, part] = split(unit) as ["labs" | "links", string];
    const target = nameOf(us.site.host);
    const rivals = us.rivals.flatMap(({ host }) => (host ? [nameOf(host)] : []));
    const asker = { siteId, runStepId, unit, signal };
    const about = { kind, address: part };
    const rhythm = "monthly" as const;
    return orInactive(context, about, async () => {
      if (kind === "labs") {
        // This part of the provider knows countries only.
        const place = { location_code: await countryOf(us.country, signal), language_code: us.language };
        if (part === "rank") {
          const got = await askNow({ endpoint: "site_rank", params: { target, ...place }, rhythm }, asker);
          const rank = readRank(got);
          return keep(context, about, got, rank ? { rank } : { state: "empty" });
        }
        if (part === "phrases") {
          const got = await askNow({ endpoint: "site_phrases", params: { target, ...place, limit: 100 }, rhythm }, asker);
          return keep(context, about, got, { phrases: readPhrases(got) });
        }
        if (part === "pages") {
          const got = await askNow({ endpoint: "site_pages", params: { target, ...place, limit: 20 }, rhythm }, asker);
          return keep(context, about, got, { pages: readPages(got) });
        }
        if (part === "traffic") {
          const got = await askNow({ endpoint: "sites_traffic", params: { targets: [target, ...rivals], ...place, item_types: ["organic"] }, rhythm }, asker);
          return keep(context, about, got, { sites: readTraffic(got) });
        }
        const [, rival] = split(part);
        const got = await askNow({ endpoint: "phrase_gap", params: { target1: nameOf(rival), target2: target, ...place, intersections: false, item_types: ["organic"], limit: 100 }, rhythm }, asker);
        return keep(context, about, got, { phrases: readGap(got) });
      }
      const since = monthBefore(createdAt);
      if (part === "clean" || part === "new" || part === "lost") {
        const got = await askNow({ endpoint: "links_domains", params: { target, ...linkRows(), ...(part === "new" && { filters: ["first_seen", ">", `${since} 00:00:00 +00:00`] }), ...(part === "lost" && { backlinks_status_type: "lost", filters: ["lost_date", ">", `${since} 00:00:00 +00:00`] }) }, rhythm }, asker);
        return keep(context, about, got, { ...readDomains(got), ...(part !== "clean" && { since }) });
      }
      if (part === "summary") {
        const got = await askNow({ endpoint: "links_summary", params: { target, rank_scale: "one_hundred" }, rhythm }, asker);
        return keep(context, about, got, { ...readSummary(got) });
      }
      if (part === "anchors") {
        const got = await askNow({ endpoint: "links_anchors", params: { target, limit: 20, order_by: ["referring_main_domains,desc"], rank_scale: "one_hundred" }, rhythm }, asker);
        return keep(context, about, got, { anchors: readAnchors(got) });
      }
      if (part === "ranks") {
        const got = await askNow({ endpoint: "links_ranks", params: { targets: [target, ...rivals], rank_scale: "one_hundred" }, rhythm }, asker);
        return keep(context, about, got, { ranks: readRanks(got) });
      }
      if (part === "spam") {
        const got = await askNow({ endpoint: "links_spam", params: { targets: [target, ...rivals] }, rhythm }, asker);
        return keep(context, about, got, { spam: readSpam(got) });
      }
      const got = await askNow({ endpoint: "links_places", params: { targets: Object.fromEntries(rivals.map((host, i) => [`${i + 1}`, host])), exclude_targets: [target], intersection_mode: "partial", backlinks_filters: ["dofollow", "=", true], limit: 1000, rank_scale: "one_hundred" }, rhythm }, asker);
      return keep(context, about, got, readPlaces(got));
    });
  },
};

/** The first reading of the competitors: their listing, advertisements, new links, and pages when they show no list of them. */
const readFirms: StepDefinition = {
  key: "read_firms",
  provider: "dataforseo",
  needs: ["snapshot_firms"],
  atOnce: 3,
  apart: true,
  async units({ siteId }) {
    const { rivals } = await usOf(siteId);
    if (!rivals.length) throw new StepError("skip", "no_competitors");
    return rivals.flatMap((one) => [`listing ${firmKey(one)}`, ...(one.host ? [`ads ${one.host}`, `links ${one.host}`, `pages ${one.host}`] : [])]);
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [us, [{ createdAt }]] = await Promise.all([usOf(siteId), db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId))]);
    const [part, key] = split(unit);
    const rival = us.rivals.find((one) => firmKey(one) === key);
    // Taken off the list while the run was under way.
    if (!rival) return;
    const asker = { siteId, runStepId, unit, signal };
    const about = { kind: "firm" as const, address: unit, firmId: rival.id };
    const rhythm = "monthly" as const;
    return orInactive(context, about, async () => {
      if (part === "listing") {
        const got = await askNow({ endpoint: "listings", params: rival.host ? { filters: ["domain", "=", nameOf(rival.host)], limit: 10 } : { title: rival.name.slice(0, 200), limit: 20 }, rhythm }, asker);
        const all = readListings(got).listings.filter(({ id }) => rival.host || id === rival.listingId);
        const listing = all.find((one) => one.id === rival.listingId) ?? all.find((one) => isHere(one, us)) ?? all[0];
        return keep(context, about, got, listing ? { listing } : { state: "empty" });
      }
      const target = nameOf(rival.host!);
      if (part === "ads") {
        const got = await askNow({ endpoint: "ads", params: { target, location_code: await countryOf(us.country, signal), depth: 40 }, rhythm }, asker);
        return keep(context, about, got, readAds(got));
      }
      if (part === "links") {
        const since = monthBefore(createdAt);
        const got = await askNow({ endpoint: "links_domains", params: { target, ...linkRows(), filters: ["first_seen", ">", `${since} 00:00:00 +00:00`] }, rhythm }, asker);
        return keep(context, about, got, { ...readDomains(got), since });
      }
      const seen = (await probes(runId, "firm_file")).find(({ address, firmId }) => firmId === rival.id && address.startsWith("sitemap "));
      if ((seen?.facts as { total?: number } | undefined)?.total) return async () => {};
      // Its website names no pages, so those the provider has seen in Google stand for them, and never for all of them.
      const got = await askNow({ endpoint: "site_pages", params: { target, location_code: await countryOf(us.country, signal), language_code: us.language, limit: 100 }, rhythm }, asker);
      return keep(context, about, got, { pages: readPages(got).map(({ url }) => url), partly: true });
    });
  },
};

const FILMS = ["youtube.com", "youtu.be", "vimeo.com"];
const isFilm = (host: string) => FILMS.some((one) => host === one || host.endsWith(`.${one}`));
/** Around a listing, in kilometres. */
export const RADIUS = 20;
const FILM_SERVICES = 3;
/** A name with the quotation marks that make it one, as the provider's search in texts takes it. */
const exactly = (name: string) => `"${name.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200)}"`;

const readListing = (after: string[]): StepDefinition => ({
  key: "read_listing",
  provider: "dataforseo",
  needs: [...after, "read_firms"],
  apart: true,
  async units({ siteId, runId }) {
    const us = await usOf(siteId);
    const cited = await db.selectDistinct({ host: answerSource.host }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, runId), eq(answer.state, "valid"), eq(answerSource.cited, true)));
    // Films are looked for only where the assistants already lead people to them.
    return ["own", "named", "category", "mentions", "trend", ...(cited.some(({ host }) => isFilm(host)) ? us.site.services.slice(0, FILM_SERVICES).map((service) => `video ${service}`) : [])];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const us = await usOf(siteId);
    const asker = { siteId, runStepId, unit, signal };
    const rhythm = "monthly" as const;
    if (unit === "own" || unit === "named") {
      const got = await askNow({ endpoint: "listings", params: unit === "own" ? { filters: ["domain", "=", nameOf(us.site.host)], limit: 10 } : { title: us.brand.slice(0, 200), limit: 20 }, rhythm }, asker);
      return keep(context, { kind: "listing", address: unit }, got, readListings(got));
    }
    if (unit === "category") {
      const about = { kind: "listing" as const, address: unit };
      const [own, firms] = await Promise.all([probes(runId, "listing"), probes(runId, "firm")]);
      const ours = mainListing(own.flatMap(({ facts }) => (facts as { listings?: Listing[] }).listings ?? []), us);
      const theirs = firms.flatMap(({ facts }) => (facts as { listing?: Listing }).listing ?? []).filter((one) => isHere(one, us));
      const from = [ours, ...theirs].find((one) => one?.categoryId && one.at);
      if (!from) return async (tx) => void (await tx.insert(siteProbe).values({ siteId, runId, ...about, problem: "category_unknown", at: new Date() }));
      const [latitude, longitude] = from.at!;
      const got = await askNow({ endpoint: "listings", params: { categories: [from.categoryId!], location_coordinate: `${latitude.toFixed(4)},${longitude.toFixed(4)},${RADIUS}`, limit: 1000 }, rhythm }, asker);
      const { listings, isWhole } = readListings(got);
      // Listings spell the city in their own way, which may not be how it was typed.
      const city = from.city ?? us.city;
      const others = listings.filter((one) => !isOurs(one, us) && (!city || isSameCity(one.city, city)));
      return keep(context, about, got, { category: from.category, radius: RADIUS, city, isWhole, others: others.length, reviews: others.flatMap(({ reviews }) => reviews ?? []).sort((a, b) => a - b) });
    }
    const about = { kind: "web" as const, address: unit };
    return orInactive(context, about, async () => {
      if (unit === "mentions") {
        const got = await askNow({ endpoint: "brand_mentions", params: { keyword: exactly(us.brand), internal_list_limit: 20 }, rhythm }, asker);
        const read = readMentions(got);
        return keep(context, about, got, read ?? { state: "empty" });
      }
      if (unit === "trend") {
        const from = new Date();
        const got = await askNow({ endpoint: "brand_trend", params: { keyword: exactly(us.brand), date_from: new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() - 11, 1)).toISOString().slice(0, 10), date_group: "month" }, rhythm }, asker);
        return keep(context, about, got, { months: readTrend(got) });
      }
      const [, service] = split(unit);
      const got = await askNow({ endpoint: "video_results", params: { keyword: service, location_code: await countryOf(us.country, signal), language_code: us.language, block_depth: 20 }, rhythm }, asker);
      return keep(context, about, got, { films: readVideos(got) });
    });
  },
});

const HOSTS = 200;
const FIRST = 10;
/** Which kind of website stands in the first ten, for the phrases and for the name, where nobody has said it yet. */
const typeHosts = ({ typeHost }: Joined): StepDefinition => {
  const found = async ({ siteId, runId }: StepContext) => {
    const us = await usOf(siteId);
    const theirs = us.rivals.flatMap(({ host }) => host ?? []);
    // Of the addresses that Google shows for the bare name, their kind tells a profile from another firm.
    const rows = (await probes(runId, "phrase", "google")).filter(({ address }) => address !== "bing" && address !== "site").flatMap(({ facts }) => ((facts as Partial<Results>).organic ?? []).filter(({ rank }) => rank <= FIRST));
    return rows.filter(({ url, host }) => !isOwn(url, us.own) && !theirs.includes(host));
  };
  return {
    key: "type_hosts",
    provider: "openrouter",
    needs: ["read_google", "type_sources"],
    atOnce: 4,
    apart: true,
    async units(context) {
      const [rows, typed, [{ at }]] = await Promise.all([found(context), db.select({ host: sourceDomain.host, at: sourceDomain.at }).from(sourceDomain), db.select({ at: run.createdAt }).from(run).where(eq(run.id, context.runId))]);
      const before = new Set(typed.filter((one) => one.at < at).map(({ host }) => host));
      const hosts = [...new Set(rows.map(({ host }) => host))].filter((host) => !before.has(host)).sort();
      if (!hosts.length) throw new StepError("skip", "all_typed");
      return hosts.slice(0, HOSTS);
    },
    run: async (host, context) => typeHost(host, (await found(context)).filter((one) => one.host === host).map(({ url, title }) => ({ url, title })), context),
  };
};

/** Own pages the assistants lead to, next to the sitemap. `kinds`: how many pages of each kind the sitemap names. */
export type CitedFacts = { total: number; partly: boolean; cited: number; isCapped: boolean; unlisted: string[]; kinds: Record<string, number>; named: { url: string; by: string[]; answers: number }[] };
const VISITED = 100;
const LONGEST_UNIT = 2000;
/** A page with fewer words in its HTML is filled in by a script. */
const FEWEST_WORDS = 20;
type Named = { url: string; page: string };
/** Every own address that an assistant or Google names, once. Those of the assistants come first. */
async function namedBy(siteId: string, runId: string) {
  const us = await usOf(siteId);
  const [cited, shown] = await Promise.all([
    db.select({ url: answerSource.url, title: answerSource.title, platform: answer.platform, at: answer.answeredAt }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, runId), eq(answer.state, "valid"), eq(answerSource.cited, true))).orderBy(asc(answer.platform), asc(answerSource.url)),
    probes(runId, "google", "phrase"),
  ]);
  const byAssistants = cited.map(({ url, title, platform, at }) => ({ url, title, by: platform as string, at: at ?? new Date(0) }));
  const byGoogle = shown.filter(({ address }) => address !== "bing").flatMap(({ facts, at }) => ((facts as Partial<Results>).organic ?? []).map(({ url, title }) => ({ url, title, by: "google", at })));
  const own = (rows: typeof byGoogle) => rows.filter(({ url }) => url.length <= LONGEST_UNIT && isOwn(url, us.own)).map((one) => ({ ...one, page: pageOf(one.url)! }));
  return { us, cited: own(byAssistants), shown: own(byGoogle) };
}
const once = (rows: Named[]) => [...new Map(rows.toReversed().map((one) => [one.page, one])).values()].toReversed();

/** Visits the own pages that assistants and Google lead to, and holds the titles they show against today's. */
const visitCited = (after: string[]): StepDefinition => {
  const pagesOf = async (runId: string) => (await probes(runId, "page", "cited")).filter(({ agent, address }) => agent === "browser" && address !== "sitemap" && address !== "titles");
  const askedAs = (facts: unknown) => pageOf((facts as Partial<ProbeFacts>).asked ?? "");
  return {
    key: "visit_cited",
    needs: [...after, "probe_site", "render_pages", "read_google"],
    apart: true,
    async units({ siteId, runId }) {
      const { cited, shown } = await namedBy(siteId, runId);
      const known = new Set((await pagesOf(runId)).filter(({ kind }) => kind === "page").map(({ facts }) => askedAs(facts)));
      return [...once([...cited, ...shown]).filter(({ page }) => !known.has(page)).slice(0, VISITED).map(({ url }) => `page ${url}`), "sitemap", "titles"];
    },
    async run(unit, context) {
      const { siteId, runId } = context;
      const { us, cited, shown } = await namedBy(siteId, runId);
      if (unit.startsWith("page ")) {
        const [, url] = split(unit);
        const got = await visit(url, context, { userAgent: AGENTS.browser, maxBytes: 10 * MB });
        return keepVisit(context, { kind: "cited", address: url }, got, factsOf(got, us.site.host));
      }
      const all = once(cited);
      const pages = await pagesOf(runId);
      if (unit === "sitemap") {
        const files = (await probes(runId, "sitemap")).filter(({ rawResponseId, statusCode }) => rawResponseId && statusCode === 200);
        const { partly = true, total = 0 } = ((await probes(runId, "sitemap")).find(({ address }) => address === "sitemap")?.facts as { about?: { partly: boolean; total: number } } | undefined)?.about ?? {};
        const listed = new Set<string | null>();
        for (const { rawResponseId } of files) {
          const { index, addresses } = sitemapOf(((await readRaw(rawResponseId, 2 * SITEMAP_BYTES)) as { text?: string } | null)?.text ?? "");
          if (!index) for (const address of addresses) listed.add(pageOf(address));
        }
        const kinds: Record<string, number> = {};
        for (const page of listed) {
          const path = page?.includes("/") ? page.slice(page.indexOf("/")) : "/";
          if (path !== "/" && !isAside(path)) kinds[kindOf(path)] = (kinds[kindOf(path)] ?? 0) + 1;
        }
        const canonical = (page: string) => (pages.find(({ facts }) => askedAs(facts) === page)?.facts as Partial<ProbeFacts> | undefined)?.page?.canonical;
        const unlisted = all.filter(({ page }) => !listed.has(page) && !listed.has(pageOf(canonical(page) ?? ""))).map(({ url }) => url);
        return keep(context, { kind: "cited", address: unit }, null, { total, partly: partly || !total, cited: all.length, isCapped: all.length > VISITED, unlisted: unlisted.slice(0, VISITED), kinds, named: all.slice(0, VISITED).map(({ url, page }) => ({ url, by: [...new Set(cited.filter((one) => one.page === page).map(({ by }) => by))], answers: cited.filter((one) => one.page === page).length })) } satisfies CitedFacts);
      }
      const [rendered, since, changes, [{ createdAt }]] = await Promise.all([probes(runId, "js"), db.select({ pageId: siteProbe.pageId, first: sql<string | null>`min(${siteProbe.at})` }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), isNotNull(siteProbe.pageId), sql`${siteProbe.facts}->>'page' is not null`)).groupBy(siteProbe.pageId), db.select({ pageId: siteChange.pageId, at: siteChange.at }).from(siteChange).where(and(eq(siteChange.siteId, siteId), eq(siteChange.field, "title"), isNotNull(siteChange.pageId))), db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId))]);
      const texts = new Map<string, string | null>();
      const said: Said[] = [];
      const seen = new Set<string>();
      for (const { url, page, title, by, at } of [...cited, ...shown]) {
        if (!title || seen.has(`${by} ${page} ${title}`)) continue;
        seen.add(`${by} ${page} ${title}`);
        const row = pages.find(({ facts }) => askedAs(facts) === page);
        const facts = (row?.facts as Partial<ProbeFacts> | undefined)?.page;
        // Of a page that is followed every change is known; of any other, only what it says today.
        // Known since before the title was read, and unchanged after it.
        const isFollowed = !!row?.pageId && since.some((one) => one.pageId === row.pageId && one.first !== null && new Date(one.first) <= at);
        const isSettled = at >= createdAt || (isFollowed && !changes.some((one) => one.pageId === row.pageId && one.at > at));
        // With scripts a page may have another title and more words. What they add was not kept, so nothing is called gone there.
        const js = rendered.find((one) => one.pageId === row?.pageId && one.pageId !== null && !one.problem)?.facts as { title?: string | null; words?: number | null } | undefined;
        const today = facts && { title: js?.title ?? facts.title, social: facts.socialTitle ?? null, headings: facts.headings };
        if (today && row?.rawResponseId && !texts.has(page)) {
          const text = visibleText(((await readRaw(row.rawResponseId, 40 * MB)) as { text?: string } | null)?.text ?? "");
          const words = wordCount(text);
          texts.set(page, words < FEWEST_WORDS || (js && ((js.title && js.title !== facts.title) || (js.words ?? 0) > words * 1.5)) ? null : text);
        }
        said.push({ url, by, said: title, today: today?.title ?? null, rawId: row?.rawResponseId ?? null, ...compareTitle(title, today ?? null, { names: us.names, host: us.site.host, text: texts.get(page) ?? null, isSettled }) });
      }
      return keep(context, { kind: "cited", address: unit }, null, { said: said.slice(0, 2 * VISITED), named: said.length } satisfies Titles);
    },
  };
};

type Packed = Awaited<ReturnType<typeof packedAnswer>>;
async function storeVisit(tx: Tx, { siteId, runId }: StepContext, about: About, { answer: given, error }: OwnReading, facts: object, packed: Packed | null) {
  const [raw] = packed ? await tx.insert(rawResponse).values({ siteId, ...packed }).returning({ id: rawResponse.id }) : [];
  await tx.insert(siteProbe).values({ siteId, runId, ...about, finalAddress: given?.address, statusCode: given?.status, problem: error?.code, facts: facts as Record<string, unknown>, rawResponseId: raw?.id, at: given?.at ?? new Date() });
}
async function keepVisit(context: StepContext, about: About, got: OwnReading, facts: object): Promise<StoreUnit> {
  const packed = got.answer ? await packedAnswer(got.answer) : null;
  return (tx) => storeVisit(tx, context, about, got, facts, packed);
}

/**
 * The first picture of each competitor's website, with which later ones are compared. It is a stranger's: the app comes under
 * its own name, once a second, and stays out of whatever robots.txt closes to it.
 */
const snapshotFirms: StepDefinition = {
  key: "snapshot_firms",
  atOnce: 5,
  apart: true,
  async units({ siteId }) {
    const hosts = (await usOf(siteId)).rivals.flatMap(({ host }) => host ?? []);
    if (!hosts.length) throw new StepError("skip", "no_competitors");
    return hosts;
  },
  async run(host, context) {
    const rival = (await usOf(context.siteId)).rivals.find((one) => one.host === host);
    if (!rival) return;
    const start = `https://${host}/`;
    const rows: Parameters<typeof storeVisit> extends [unknown, unknown, ...infer Rest] ? Rest[] : never = [];
    const add = async (kind: "firm_page" | "firm_file", address: string, got: OwnReading, facts: object) => void rows.push([{ kind, address, firmId: rival.id }, { ...got, ...(got.answer && { answer: { ...got.answer, text: "" } }) } as OwnReading, facts, got.answer ? await packedAnswer(got.answer) : null]);
    const store: StoreUnit = async (tx) => {
      for (const row of rows) await storeVisit(tx, context, ...row);
    };
    const robots = await visit(new URL("/robots.txt", start).href, context);
    const state = robotsState(robots.answer?.status ?? null, robots.answer?.text ?? "");
    await add("firm_file", `robots ${host}`, robots, { state });
    // A website that does not answer, or whose rules cannot be read, is left alone.
    if (state === "stops") return store;
    const rules = parseRobots(state === "read" ? robots.answer!.text : "");
    const mayRead = (address: string) => {
      const url = URL.parse(address);
      // Another website has rules of its own, which were not read.
      return !!url && siteAddress(address)?.host === host && accessOf(rules, ROBOT_NAME, url.pathname + url.search).allowed;
    };
    const refused = (address: string): StoreUnit => async (tx) => void (await tx.insert(siteProbe).values({ siteId: context.siteId, runId: context.runId, kind: "firm_page", address, firmId: rival.id, problem: "robots_refused", at: new Date() }));
    const closed: string[] = [];
    let home: OwnReading | null = null;
    if (mayRead(start)) {
      home = await visit(start, context, { mayFollow: mayRead });
      await add("firm_page", start, home, factsOf(home, host));
    } else closed.push(start);
    const files: OwnReading[] = [];
    const { addresses, partly } = await readSitemap(robots, { start, host }, context, async (_, got) => void files.push(got), mayRead);
    // What it names may change by the next month, so it is kept whole and said to be whole or not.
    for (const [i, got] of files.entries()) await add("firm_file", i ? `file ${i} ${host}` : `sitemap ${host}`, got, i ? {} : { total: addresses.length, partly, isCut: addresses.length > 1000, first: addresses.slice(0, 1000).flatMap((one) => cut(one, 500) ?? []) });
    const from = home?.answer?.status === 200 && siteAddress(home.answer.address)?.host === host ? home.answer : null;
    const routes = chooseRoutes({ home: from?.address ?? start, basePath: "", links: from ? linksOf(from.text, from.address) : [], sitemap: addresses }).slice(1);
    for (const { address } of routes) {
      const url = new URL(address, from?.address ?? start).href;
      if (!mayRead(url)) {
        closed.push(url);
        continue;
      }
      const got = await visit(url, context, { mayFollow: mayRead });
      await add("firm_page", url, got, factsOf(got, host));
    }
    return async (tx) => {
      await store(tx);
      for (const address of closed) await refused(address)(tx);
    };
  },
};

/** `asking`: the steps of the run whose answers say which pages the assistants lead to. */
export const outsideSteps = (joined: Joined, asking: string[]): StepDefinition[] => [readGoogle(joined), readPosition, snapshotFirms, readFirms, readListing(asking), typeHosts(joined), visitCited(asking)];
export const OUTSIDE_STEPS = ["read_google", "read_position", "snapshot_firms", "read_firms", "read_listing", "type_hosts", "visit_cited"];
