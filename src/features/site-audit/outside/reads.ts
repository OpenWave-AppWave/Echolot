import { z } from "zod";
import { siteAddress } from "@/lib/site-address";
import { type Answer, readSerp, rowsOf } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";

// What each answer about the surroundings of a website holds. An empty one is `null` or "no rows", and never a zero.

const LONGEST = 300;
/** Cut so that the database can store it. */
export const cut = (value: string | null | undefined, most = LONGEST) => value?.replaceAll("\0", "").slice(0, most).toWellFormed() || null;
const text = z.string().nullish();
const number = z.number().nullish();
/** The first row of an answer that has no list. */
function oneOf<T>(answer: Answer, shape: z.ZodType<T>): T | null {
  if (answer.state === "empty") return null;
  const read = shape.safeParse(answer.result[0]).data;
  if (!read) throw new StepError("unit", "not_understood");
  return read;
}

/** `null`: the block was not read, which is not "none". */
export type Known<T> = T[] | null;
export type Result = { rank: number; url: string; host: string; title: string | null; /** What the engine shows under the title. */ text?: string | null };
export type Listed = { title: string | null; host: string | null; cid: string | null };
export type Results = {
  /** How many results the engine says there are: an estimate. */
  total: number | null;
  organic: Known<Result>;
  /** Null: not known whether there is one. */
  overview: boolean | null;
  sources: { url: string; host: string; title: string | null }[];
  maps: Known<Listed>;
  /** The panel about a firm beside the results. */
  panel: Known<Listed>;
  questions: Known<string>;
};
const hostOf = (url: string | null | undefined) => siteAddress(url ?? "")?.host ?? null;
/** Of an address that a link can lead to; one without "https://" is none. */
const linkHost = (url: string | null | undefined) => (url && URL.parse(url) ? hostOf(url) : null);
const MOST_ROWS = 100;

export function readResults(answer: Answer<"google_results">): Results {
  const serp = readSerp(answer);
  const known = <T, R>(block: { state: string; items?: T[] }, read: (item: T) => R[]): Known<R> => (block.state === "unknown" ? null : (block.items ?? []).slice(0, MOST_ROWS).flatMap(read));
  const total = answer.state === "empty" ? null : (z.looseObject({ se_results_count: number }).safeParse(answer.result[0]).data?.se_results_count ?? null);
  const overview = serp.ai_overview;
  return {
    total,
    organic: known(serp.organic, ({ rank_group: rank, url, title, description }) => (linkHost(url) ? [{ rank, url: cut(url, 2000)!, host: linkHost(url)!, title: cut(title), text: cut(description) }] : [])),
    overview: overview.state === "unknown" ? null : overview.state === "present",
    sources: overview.state === "present" ? overview.items.flatMap(({ references }) => references ?? []).slice(0, MOST_ROWS).flatMap(({ url, title }) => (linkHost(url) ? [{ url: cut(url, 2000)!, host: linkHost(url)!, title: cut(title) }] : [])) : [],
    maps: known(serp.local_pack, ({ title, domain, url, cid }) => [{ title: cut(title), host: hostOf(domain || url), cid: cut(cid) }]),
    panel: known(serp.knowledge_graph, ({ title, url, cid }) => [{ title: cut(title), host: hostOf(url), cid: cut(cid) }]),
    questions: known(serp.people_also_ask, ({ items }) => (items ?? []).flatMap(({ title }) => cut(title) ?? [])),
  };
}

const BING = z.looseObject({ type: z.string(), url: text, title: text, rank_group: number });
/** For markets outside the biggest ones the provider's Bing is not reliable, so nothing is concluded from it. */
export const readBing = (answer: Answer<"bing_results">) => ({ organic: rowsOf(answer, BING).flatMap(({ type, url, title, rank_group: rank }): Result[] => (type === "organic" && url && linkHost(url) ? [{ rank: rank ?? 0, url: cut(url, 2000)!, host: linkHost(url)!, title: cut(title) }] : [])) });

const PLACES = z.looseObject({ pos_1: number, pos_2_3: number, pos_4_10: number, pos_11_20: number, etv: number, count: number });
const ORGANIC = z.looseObject({ organic: PLACES.nullish() });
/** On how many phrases the website stands, and where. An estimate of the provider, renewed once a week. */
const placesIn = (one: z.infer<typeof PLACES>) => ({ first3: (one.pos_1 ?? 0) + (one.pos_2_3 ?? 0), first10: (one.pos_1 ?? 0) + (one.pos_2_3 ?? 0) + (one.pos_4_10 ?? 0), to20: one.pos_11_20 ?? 0, phrases: one.count ?? 0, visits: one.etv ?? 0 });
export const readRank = (answer: Answer<"site_rank">) => {
  const organic = rowsOf(answer, z.looseObject({ metrics: ORGANIC.nullish() }))[0]?.metrics?.organic;
  return organic?.count ? placesIn(organic) : null;
};
export const readPages = (answer: Answer<"site_pages">) => rowsOf(answer, z.looseObject({ page_address: z.string(), metrics: ORGANIC.nullish() })).flatMap(({ page_address: url, metrics }) => (metrics?.organic ? [{ url: cut(url, 2000)!, ...placesIn(metrics.organic) }] : []));
const RANKED = z.looseObject({ keyword_data: z.looseObject({ keyword: z.string(), keyword_info: z.looseObject({ search_volume: number }).nullish() }), ranked_serp_element: z.looseObject({ serp_item: z.looseObject({ rank_group: number, url: text }).nullish() }).nullish() });
export const readPhrases = (answer: Answer<"site_phrases">) => rowsOf(answer, RANKED).map(({ keyword_data: { keyword, keyword_info: info }, ranked_serp_element: at }) => ({ phrase: cut(keyword)!, volume: info?.search_volume ?? null, rank: at?.serp_item?.rank_group ?? null, url: cut(at?.serp_item?.url, 2000) }));
const MONTHS = z.array(z.looseObject({ year: z.int(), month: z.int(), etv: number, count: number }));
export const readTraffic = (answer: Answer<"sites_traffic">) =>
  rowsOf(answer, z.looseObject({ target: z.string(), metrics: z.looseObject({ organic: MONTHS.nullish() }).nullish() })).map(({ target, metrics }) => ({
    host: target.toLowerCase(),
    months: (metrics?.organic ?? []).map(({ year, month, etv, count }) => ({ month: `${year}-${String(month).padStart(2, "0")}`, visits: etv ?? null, phrases: count ?? null })).sort((a, b) => (a.month < b.month ? -1 : 1)),
  }));
const GAP = z.looseObject({ keyword_data: z.looseObject({ keyword: z.string(), keyword_info: z.looseObject({ search_volume: number }).nullish(), search_intent_info: z.looseObject({ main_intent: text }).nullish() }), first_domain_serp_element: z.looseObject({ rank_group: number, url: text }).nullish() });
export const readGap = (answer: Answer<"phrase_gap">) => rowsOf(answer, GAP).map(({ keyword_data: { keyword, keyword_info: info, search_intent_info: intent }, first_domain_serp_element: at }) => ({ phrase: cut(keyword)!, volume: info?.search_volume ?? null, intent: cut(intent?.main_intent), rank: at?.rank_group ?? null, url: cut(at?.url, 2000) }));

/** Links from domains with a higher score look like spam. A starting value, and the only place that says it. */
const MOST_SPAM = 30;
const TOTAL = z.looseObject({ total_count: number, items: z.array(z.unknown()).nullish() });
/** `isWhole`: every row there is was given, so what is counted here is the number and not "at least". */
const isWhole = (answer: Answer) => {
  const read = oneOf(answer, TOTAL);
  return !read || (read.total_count ?? Infinity) <= (read.items?.length ?? 0);
};
const REFERRING = z.looseObject({ domain: z.string(), rank: number, backlinks_spam_score: number });
const SHOWN = 20;
/** One without a score is not known to be clean. */
const isClean = ({ backlinks_spam_score: spam }: { backlinks_spam_score?: number | null }) => spam != null && spam <= MOST_SPAM;
/** `hosts`: every one that is counted; a reading from before they were kept has none. */
type Domains = { domains: number; isWhole: boolean; first: { host: string; rank: number | null }[]; hosts?: string[] };
/** Domains whose link passes its weight on and does not look like spam. The raw number says nothing, so it is not kept. */
export function readDomains(answer: Answer<"links_domains">): Domains {
  const rows = rowsOf(answer, REFERRING);
  const clean = rows.filter(isClean);
  return { domains: clean.length, isWhole: isWhole(answer) && rows.every((one) => one.backlinks_spam_score != null), first: clean.slice(0, SHOWN).map(({ domain, rank }) => ({ host: cut(domain)!, rank: rank ?? null })), hosts: clean.map(({ domain }) => cut(domain)!.toLowerCase()) };
}
export const readSummary = (answer: Answer<"links_summary">) => {
  const read = oneOf(answer, z.looseObject({ rank: number, broken_backlinks: number, broken_pages: number, first_seen: text, info: z.looseObject({ target_spam_score: number }).nullish() }));
  return read && { rank: read.rank ?? null, spam: read.info?.target_spam_score ?? null, brokenLinks: read.broken_backlinks ?? null, brokenPages: read.broken_pages ?? null, since: cut(read.first_seen, 10) };
};
export const readAnchors = (answer: Answer<"links_anchors">) => rowsOf(answer, z.looseObject({ anchor: text, referring_main_domains: number, backlinks_spam_score: number })).filter(isClean).map(({ anchor, referring_main_domains: domains }) => ({ anchor: cut(anchor), domains: domains ?? null }));
export const readRanks = (answer: Answer<"links_ranks">) => rowsOf(answer, z.looseObject({ target: z.string(), rank: number })).map(({ target, rank }) => ({ host: target.toLowerCase(), rank: rank ?? null }));
export const readSpam = (answer: Answer<"links_spam">) => rowsOf(answer, z.looseObject({ target: z.string(), spam_score: number })).map(({ target, spam_score: spam }) => ({ host: target.toLowerCase(), spam: spam ?? null }));
const SHARED = z.looseObject({ domain_intersection: z.record(z.string(), z.looseObject({ target: z.string(), rank: number, backlinks_spam_score: number })) });
/** Domains that link to two competitors or more and not to us. */
export function readPlaces(answer: Answer<"links_places">) {
  const places = rowsOf(answer, SHARED).flatMap(({ domain_intersection: of }) => {
    const links = Object.values(of);
    return links.length > 1 && links.every(isClean) ? [{ host: links[0].target.toLowerCase(), firms: links.length, rank: links[0].rank ?? null }] : [];
  });
  return { places: places.sort((a, b) => b.firms - a.firms || (b.rank ?? 0) - (a.rank ?? 0)).slice(0, MOST_ROWS), isWhole: isWhole(answer) };
}

const HOURS = z.looseObject({ work_hours: z.looseObject({ timetable: z.record(z.string(), z.unknown()).nullish() }).nullish() });
const LISTING = z.looseObject({ title: z.string(), description: text, category: text, category_ids: z.array(z.string()).nullish(), additional_categories: z.array(z.string()).nullish(), cid: text, place_id: text, address: text, address_info: z.looseObject({ address: text, city: text }).nullish(), phone: text, url: text, domain: text, latitude: number, longitude: number, is_claimed: z.boolean().nullish(), total_photos: number, rating: z.looseObject({ value: number, votes_count: number }).nullish(), work_time: HOURS.nullish() });
export type Listing = { id: string | null; title: string; host: string | null; phone: string | null; street: string | null; city: string | null; category: string | null; categoryId: string | null; more: string[]; at: [number, number] | null; rating: number | null; reviews: number | null; hasDescription: boolean; hasHours: boolean; isClaimed: boolean | null };
/** The database of listings, which is not Google itself: what it lacks may still be on the map. */
export const readListings = (answer: Answer<"listings">) => ({
  isWhole: isWhole(answer),
  listings: [...new Map(rowsOf(answer, LISTING).map((one, i): [string, Listing] => [one.cid ?? one.place_id ?? `${i}`, {
    id: cut(one.cid ?? one.place_id), title: cut(one.title) ?? "", host: hostOf(one.domain || one.url), phone: cut(one.phone, 40), street: cut(one.address_info?.address ?? one.address), city: cut(one.address_info?.city),
    category: cut(one.category), categoryId: cut(one.category_ids?.[0]), more: (one.additional_categories ?? []).slice(0, 10).flatMap((name) => cut(name) ?? []), at: one.latitude != null && one.longitude != null ? [one.latitude, one.longitude] : null,
    rating: one.rating?.value ?? null, reviews: one.rating?.votes_count ?? null, hasDescription: !!one.description?.trim(), hasHours: !!one.work_time?.work_hours?.timetable, isClaimed: one.is_claimed ?? null,
  }])).values()],
});

const SUMMARY = z.looseObject({ total_count: number, top_domains: z.array(z.looseObject({ domain: z.string(), count: z.number() })).nullish(), connotation_types: z.looseObject({ positive: number, negative: number, neutral: number }).nullish() });
export const readMentions = (answer: Answer<"brand_mentions">) => {
  const read = oneOf(answer, SUMMARY);
  if (!read?.total_count) return null;
  const { positive, negative, neutral } = read.connotation_types ?? {};
  return { count: read.total_count, hosts: (read.top_domains ?? []).slice(0, SHOWN).map(({ domain, count }) => ({ host: cut(domain)!.toLowerCase(), count })), tone: { positive: positive ?? null, negative: negative ?? null, neutral: neutral ?? null } };
};
const PAGES = 100;
/** What the provider could not judge stays: the app opens each of these pages itself. The documents give this score as a text too. */
const isSpam = (score: string | number | null | undefined) => Number(score ?? 0) > MOST_SPAM;
const score = z.union([z.number(), z.string()]).nullish();
/** Pages that link to an address of ours that did not work when the provider looked. It may work again, so the app looks itself before it says so. */
export const readBroken = (answer: Answer<"links_broken">) =>
  rowsOf(answer, z.looseObject({ url_from: text, url_to: text, backlink_spam_score: score })).filter((one) => !isSpam(one.backlink_spam_score)).slice(0, PAGES).flatMap(({ url_from: url, url_to: to }) => (linkHost(url) && linkHost(to) ? [{ url: cut(url, 2000)!, to: cut(to, 2000)! }] : []));
/** Pages of others that write the name. Who wrote them is not kept. */
export const readNaming = (answer: Answer<"brand_pages">) =>
  rowsOf(answer, z.looseObject({ url: text, spam_score: score, content_info: z.looseObject({ title: text, main_title: text }).nullish() })).filter((one) => !isSpam(one.spam_score)).slice(0, PAGES).flatMap(({ url, content_info: info }) => (linkHost(url) ? [{ url: cut(url, 2000)!, title: cut(info?.main_title ?? info?.title) }] : []));
/** One row a month, without a list around them. */
export const readTrend = (answer: Answer<"brand_trend">) => (answer.state === "empty" ? [] : answer.result.flatMap((row) => z.looseObject({ date: z.string(), total_count: z.number() }).safeParse(row).data ?? []).map(({ date, total_count: count }) => ({ month: date.slice(0, 7), count })));
export const readVideos = (answer: Answer<"video_results">) => rowsOf(answer, z.looseObject({ type: z.string(), title: text, url: text, channel_name: text, channel_url: text, views_count: number })).filter(({ type }) => type === "youtube_video").slice(0, SHOWN).map((one) => ({ title: cut(one.title), url: cut(one.url, 2000), channel: cut(one.channel_name), channelUrl: cut(one.channel_url, 2000), views: one.views_count ?? null }));
const RECENT_DAYS = 30;
/**
 * Advertisements Google shows of one advertiser. None seen is "not seen", and says nothing about other systems. `recent`: shown
 * in the last 30 days before the reading; `first`: since when. Unless `isWhole`, both numbers are "at least".
 */
export const readAds = (answer: Answer<"ads">) => {
  const rows = rowsOf(answer, z.looseObject({ type: z.string(), format: text, first_shown: text, last_shown: text })).filter(({ type }) => type === "ads_search");
  const days = (key: "first_shown" | "last_shown") => rows.flatMap((one) => cut(one[key], 10) ?? []).sort();
  const since = new Date((answer.readAt ?? new Date()).getTime() - RECENT_DAYS * 86_400_000).toISOString().slice(0, 10);
  return { count: rows.length, isWhole: rows.length < 40, recent: days("last_shown").filter((day) => day >= since).length, first: days("first_shown")[0] ?? null, last: days("last_shown").at(-1) ?? null };
};

/** "2026-12-23 08:15:00 +00:00" */
const MOMENT = z.string().transform((said) => new Date(said.replace(" ", "T").replace(" ", ""))).refine((at) => !Number.isNaN(at.getTime()));
const newest = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at);
const askedDepth = (answer: Answer) => Number(answer.parameters.depth);
/** What a firm posted on its listing. */
export const readPosts = (answer: Answer<"business_updates">) => {
  const rows = rowsOf(answer, z.looseObject({ timestamp: MOMENT, post_text: text, snippet: text, url: text }));
  return { posts: rows.map((one) => ({ at: one.timestamp.toISOString(), text: cut(one.post_text ?? one.snippet), url: linkHost(one.url) && cut(one.url, 2000) })).sort(newest), isWhole: rows.length < askedDepth(answer) };
};

const MONTHS_OF_PRESS = 3;
const ARTICLE = z.looseObject({ title: z.string(), url: z.string(), snippet: text, timestamp: MOMENT.nullish().catch(null) });
/**
 * Articles of the last three months, by their own date: the provider is only asked to keep to them. `isWhole`: every article
 * Google has was read, so one that is not here is not there.
 */
export const readNews = (answer: Answer<"google_news">) => {
  // Some stand together in a block.
  const rows = rowsOf(answer, z.looseObject({ items: z.array(z.unknown()).nullish() })).flatMap((one): unknown[] => one.items ?? [one]);
  const read = rows.flatMap((row) => ARTICLE.safeParse(row).data ?? []);
  if (rows.length && !read.length) throw new StepError("unit", "not_understood");
  const dated = read.flatMap(({ title, url, snippet, timestamp }) => (timestamp && linkHost(url) ? [{ at: timestamp.toISOString(), host: linkHost(url)!, url: cut(url, 2000)!, title: cut(title), text: cut(snippet) }] : []));
  const since = new Date(answer.readAt ?? new Date());
  since.setUTCMonth(since.getUTCMonth() - MONTHS_OF_PRESS);
  return { articles: dated.filter(({ at }) => at >= since.toISOString()).sort(newest), isWhole: answer.state === "done" && rows.length < askedDepth(answer) && dated.length === rows.length };
};
