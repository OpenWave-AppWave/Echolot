import { and, eq } from "drizzle-orm";
import { isOwn } from "@/lib/own-address";
import { bingSourceOf } from "@/platform/db/bing-pages";
import { db } from "@/platform/db/client";
import { comparisonDue } from "@/platform/db/rivals";
import { answer, answerSource, run, siteProbe, sourceDomain } from "@/platform/db/schema";
import { askNow, type Asker, placesOf, type Question, queueStep } from "@/platform/providers/dataforseo";
import { AT_ONCE, itemsOf, joinedUnits } from "@/platform/runs/joined-units";
import { endedZero } from "@/platform/runs/start-run";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { ASKED } from "./absence";
import { isHere, isOurs, isSameCity, mainListing } from "./contacts";
import { type About, keep, probes, split } from "./kept";
import { type Listing, readAds, readAnchors, readBing, readBroken, readDomains, readGap, readListings, readMentions, readNaming, readNews, readPages, readPhrases, readPlaces, readPosts, readRank, readRanks, readResults, readSpam, readSummary, readTraffic, readTrend, readVideos, type Results } from "./reads";
import { type Rival, type Surroundings, usOf } from "./us";
import { snapshotFirms, visitCited } from "./visits";

/** What other features know. The worker joins them: a feature reads no other. */
export type Joined = {
  buyingPhrases: (siteId: string) => Promise<string[]>;
  typeHosts: (seen: { host: string; pages: { url: string; title: string | null }[] }[], context: Pick<StepContext, "siteId" | "runStepId" | "signal">) => Promise<StoreUnit>;
};

const DAY = 24 * 3600 * 1000;
const nameOf = (host: string) => host.replace(/:\d+$/, "");
const firmKey = ({ host, listingId }: Rival) => host ?? listingId!;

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
      // A repeat searches what point zero searched: what was learned about phrases since would make two measurements of two things.
      const [{ kind }] = await db.select({ kind: run.kind }).from(run).where(eq(run.id, context.runId));
      const zero = kind === "cycle" ? await endedZero(context.siteId) : undefined;
      const [first] = zero ? (await probes(zero.id, "google")).filter(({ address }) => address === "chosen") : [];
      phrases = (first?.facts as { phrases?: string[] } | undefined)?.phrases ?? (await buyingPhrases(context.siteId));
      // Written down at once: after a restart, and when a phrase cannot be read, the choice is still known.
      await db.transaction(keep(context, { kind: "google", address: "chosen" }, null, { phrases }));
    }
    // Bing itself says more, and costs nothing.
    const isConnected = !!(await bingSourceOf(context.siteId))?.confirmedAt;
    return ["brand", "brand_service", "site", ...(isConnected ? [] : ["bing"]), ...phrases.map((one) => `phrase ${one}`)];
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
      const got = await askNow({ endpoint: "google_results", params: { keyword, ...place, device: "mobile", depth: ASKED.phrase, load_async_ai_overview: true, people_also_ask_click_depth: 2 }, rhythm: "monthly" }, asker);
      return keep(context, { kind: "phrase", address: keyword }, got, readResults(got));
    }
    // A second search that holds the name is never the first one again: a website is denied only by two questions.
    const keyword = unit === "site" ? `site:${us.site.host}${us.site.basePath}` : unit === "brand" ? us.brand : `${us.brand} ${us.site.services[0] || us.city || nameOf(us.site.host)}`;
    const got = await askNow({ endpoint: "google_results", params: { keyword, ...place, device: "desktop", depth: unit === "site" ? ASKED.site : ASKED.name, load_async_ai_overview: false }, rhythm: "monthly" }, asker);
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
    return ["labs rank", "labs phrases", "labs pages", "labs traffic", ...hosts.map((host) => `labs gap ${host}`), "links summary", "links clean", "links new", "links lost", "links anchors", "links ranks", "links spam", "links broken", ...(hosts.length > 1 ? ["links places"] : [])];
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
      if (part === "broken") {
        const got = await askNow({ endpoint: "links_broken", params: { target, mode: "one_per_domain", filters: ["is_broken", "=", true], order_by: ["domain_from_rank,desc"], limit: 100, rank_scale: "one_hundred" }, rhythm }, asker);
        return keep(context, about, got, { pages: readBroken(got) });
      }
      const got = await askNow({ endpoint: "links_places", params: { targets: Object.fromEntries(rivals.map((host, i) => [`${i + 1}`, host])), exclude_targets: [target], intersection_mode: "partial", backlinks_filters: ["dofollow", "=", true], limit: 1000, rank_scale: "one_hundred" }, rhythm }, asker);
      return keep(context, about, got, readPlaces(got));
    });
  },
};

const listingOf = async (rival: Rival, us: Surroundings, asker: Asker) => {
  const got = await askNow({ endpoint: "listings", params: rival.host ? { filters: ["domain", "=", nameOf(rival.host)], limit: 10 } : { title: rival.name.slice(0, 200), limit: 20 }, rhythm: "monthly" }, asker);
  const all = readListings(got).listings.filter(({ id }) => rival.host || id === rival.listingId);
  return { got, listing: all.find((one) => one.id === rival.listingId) ?? all.find((one) => isHere(one, us)) ?? all[0] };
};
/** By what the posts of a firm are asked for. It is the listing's own question, asked in its name, so it is paid once. */
async function listingKey(rival: Rival, us: Surroundings, { siteId, runStepId, signal }: StepContext) {
  const id = rival.listingId ?? (await listingOf(rival, us, { siteId, runStepId, unit: `listing ${firmKey(rival)}`, signal })).listing?.id;
  return id ? (/^\d+$/.test(id) ? `cid:${id}` : `place_id:${id}`) : null;
}
const POSTS = "posts ";
const posts = queueStep<Question<"business_updates">>({
  key: "read_firms",
  async questions(context) {
    const us = await usOf(context.siteId);
    const place = { location_code: us.site.locationCode ?? (await countryOf(us.country, context.signal)), language_code: us.language };
    const questions: Record<string, Question<"business_updates">> = {};
    for (const rival of us.rivals) {
      const keyword = await listingKey(rival, us, context).catch((error: unknown) => {
        // The firm's own unit says so; the others are asked.
        if (error instanceof StepError && error.kind === "unit") return null;
        throw error;
      });
      if (keyword) questions[`${POSTS}${firmKey(rival)}`] = { endpoint: "business_updates", params: { keyword, ...place, depth: 10 }, rhythm: "monthly" };
    }
    return questions;
  },
  async store(unit, answer, context) {
    const rival = (await usOf(context.siteId)).rivals.find((one) => `${POSTS}${firmKey(one)}` === unit)!;
    const got = await answer();
    return keep(context, { kind: "firm", address: unit, firmId: rival.id }, got, readPosts(got));
  },
});
/** How much of the press about a firm is read: its newest. */
const NEWS = 10;

/** What only a comparison of competitors needs. An admin says yes to it, except for the links at point zero, which a person starts. */
async function bought({ runId }: StepContext, { site: { rivalsSince } }: Surroundings) {
  const [{ kind }] = await db.select({ kind: run.kind }).from(run).where(eq(run.id, runId));
  const isCompared = !!rivalsSince && (await comparisonDue(runId));
  return { clean: isCompared || kind === "point_zero", promotion: isCompared };
}

/** The competitors in the provider's databases: their listing, advertisements, links, posts, press, and pages when they show no list of them. */
const readFirms: StepDefinition = {
  key: "read_firms",
  provider: "dataforseo",
  needs: ["snapshot_firms"],
  atOnce: 3,
  apart: true,
  async units(context) {
    const us = await usOf(context.siteId);
    if (!us.rivals.length) throw new StepError("skip", "no_competitors");
    const { clean, promotion } = await bought(context, us);
    return [
      ...us.rivals.flatMap((one) => [`listing ${firmKey(one)}`, ...(one.host ? [`ads ${one.host}`, `links ${one.host}`, `pages ${one.host}`, ...(clean ? [`clean ${one.host}`] : [])] : []), ...(promotion ? [`${POSTS}${firmKey(one)}`, `news ${firmKey(one)}`] : [])]),
    ];
  },
  async order(units, context) {
    const asked = units.filter((unit) => unit.startsWith(POSTS));
    const known = asked.length ? await posts.units(context) : [];
    const some = asked.filter((unit) => known.includes(unit));
    if (some.length) await posts.order!(some, context);
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [us, [{ createdAt }]] = await Promise.all([usOf(siteId), db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId))]);
    const [part, key] = split(unit);
    const asker = { siteId, runStepId, unit, signal };
    const rhythm = "monthly" as const;
    // The yes may have been taken back since the units were named.
    if (["clean", "posts", "news"].includes(part) && !(await bought(context, us))[part === "clean" ? "clean" : "promotion"]) return;
    const rival = us.rivals.find((one) => firmKey(one) === key);
    // Taken off the list while the run was under way.
    if (!rival) return;
    const about = { kind: "firm" as const, address: unit, firmId: rival.id };
    return orInactive(context, about, async () => {
      if (part === "listing") {
        const { got, listing } = await listingOf(rival, us, asker);
        return keep(context, about, got, listing ? { listing } : { state: "empty" });
      }
      if (part === "posts") {
        if (await listingKey(rival, us, context)) return (await posts.run(unit, context))!;
        return async (tx) => void (await tx.insert(siteProbe).values({ siteId, runId, ...about, problem: "no_listing", at: new Date() }));
      }
      if (part === "news") {
        const got = await askNow({ endpoint: "google_news", params: { keyword: exactly(rival.name), location_code: await countryOf(us.country, signal), language_code: us.language, depth: NEWS, search_param: "&tbs=qdr:m3" }, rhythm }, asker);
        return keep(context, about, got, readNews(got));
      }
      const target = nameOf(rival.host!);
      if (part === "clean") {
        const got = await askNow({ endpoint: "links_domains", params: { target, ...linkRows() }, rhythm }, asker);
        return keep(context, about, got, readDomains(got));
      }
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
const RADIUS = 20;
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
    return ["own", "named", "category", "mentions", "pages", "trend", ...(cited.some(({ host }) => isFilm(host)) ? us.site.services.slice(0, FILM_SERVICES).map((service) => `video ${service}`) : [])];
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
      const known = own.flatMap(({ facts }) => (facts as { listings?: Listing[] }).listings ?? []).filter((one) => isOurs(one, us));
      const ours = mainListing(known, us);
      const theirs = firms.flatMap(({ facts }) => (facts as { listing?: Listing }).listing ?? []).filter((one) => isHere(one, us));
      const from = [ours, ...theirs].find((one) => one?.categoryId && one.at);
      if (!from) return async (tx) => void (await tx.insert(siteProbe).values({ siteId, runId, ...about, problem: "category_unknown", at: new Date() }));
      const [latitude, longitude] = from.at!;
      const got = await askNow({ endpoint: "listings", params: { categories: [from.categoryId!], location_coordinate: `${latitude.toFixed(4)},${longitude.toFixed(4)},${RADIUS}`, limit: 1000 }, rhythm }, asker);
      const { listings, isWhole } = readListings(got);
      // Listings spell the city in their own way, which may not be how it was typed.
      const city = from.city ?? us.city;
      // The same listing may come back here without its website, and is still ours.
      const others = listings.filter((one) => !isOurs(one, us) && !known.some(({ id }) => id !== null && id === one.id) && (!city || isSameCity(one.city, city)));
      return keep(context, about, got, { category: from.category, radius: RADIUS, city, isWhole, others: others.length, reviews: others.flatMap(({ reviews }) => reviews ?? []).sort((a, b) => a - b), ratings: others.flatMap(({ rating }) => rating ?? []).sort((a, b) => a - b) });
    }
    const about = { kind: "web" as const, address: unit };
    return orInactive(context, about, async () => {
      if (unit === "mentions") {
        const got = await askNow({ endpoint: "brand_mentions", params: { keyword: exactly(us.brand), internal_list_limit: 20 }, rhythm }, asker);
        const read = readMentions(got);
        return keep(context, about, got, read ?? { state: "empty" });
      }
      if (unit === "pages") {
        const got = await askNow({ endpoint: "brand_pages", params: { keyword: exactly(us.brand), search_mode: "one_per_domain", filters: ["main_domain", "<>", nameOf(us.site.host)], order_by: ["domain_rank,desc"], limit: 50, rank_scale: "one_hundred" }, rhythm }, asker);
        return keep(context, about, got, { pages: readNaming(got) });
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
const typeFirst = ({ typeHosts }: Joined): StepDefinition => {
  const found = async ({ siteId, runId }: StepContext) => {
    const us = await usOf(siteId);
    const theirs = us.rivals.flatMap(({ host, alsoHosts }) => [...(host ? [host] : []), ...alsoHosts]);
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
      return joinedUnits(context, hosts.slice(0, HOSTS), AT_ONCE.domains);
    },
    async run(unit, context) {
      const rows = await found(context);
      return typeHosts(itemsOf(unit).map((host) => ({ host, pages: rows.filter((one) => one.host === host) })), context);
    },
  };
};

/** `asking`: the steps of the run whose answers say which pages the assistants lead to. */
export const outsideSteps = (joined: Joined, asking: string[]): StepDefinition[] => [readGoogle(joined), readPosition, snapshotFirms, readFirms, readListing(asking), typeFirst(joined), visitCited(asking)];
export const OUTSIDE_STEPS = ["read_google", "read_position", "snapshot_firms", "read_firms", "read_listing", "type_hosts", "visit_cited"];
