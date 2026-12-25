import { z } from "zod";
import { BingError, understood } from "./errors";
import { call } from "./http";

export { BingError } from "./errors";
export { type Answer, bingOrigin } from "./http";

// The questions to Bing Webmaster Tools, and the one thing it is told. Unverified: names and shapes are those of the public documentation, no live account has
// answered yet. That is why an answer in another shape is an error, never a zero.

/**
 * "/Date(1766044800000-0800)/": the moment, and its day where Bing counts it. Null for the first year, which Bing writes for
 * "never". Exported for the tests.
 */
export function dateOf(text: string): { at: Date; day: string } | null {
  const [, ms, sign, hours, minutes] = /^\/Date\((-?\d{1,15})(?:([+-])(\d{2})(\d{2}))?\)\/$/.exec(text) ?? [];
  const at = new Date(Number(ms ?? NaN));
  if (Number.isNaN(at.getTime())) throw new BingError("not_understood");
  if (at.getUTCFullYear() <= 1) return null;
  const offset = sign ? Number(`${sign}1`) * (Number(hours) * 60 + Number(minutes)) : 0;
  return { at, day: new Date(at.getTime() + offset * 60_000).toISOString().slice(0, 10) };
}
const count = z.number().nonnegative().transform(Math.round);
const dated = z.string().transform(dateOf);

/** The websites of the key's account. Those of other people are among them, so the answer is not kept. */
export const userSites = async (key: string) => understood(z.array(z.object({ Url: z.string(), IsVerified: z.boolean() })), (await call("GetUserSites", key)).json).map(({ Url, IsVerified }) => ({ url: Url, verified: IsVerified }));

/**
 * The top queries, or the top pages, of each week; `day` is the one Bing gives for the week. In the report of pages the field
 * `Query` holds the address. Its average positions are left out: they are means of a top list.
 */
export async function weeklyStats(key: string, siteUrl: string, grain: "query" | "page") {
  const { json, raw } = await call(grain === "query" ? "GetQueryStats" : "GetPageStats", key, { siteUrl });
  const rows = understood(z.array(z.object({ Date: dated, Query: z.string(), Clicks: count, Impressions: count })), json);
  return { rows: rows.flatMap(({ Date: date, Query, Clicks, Impressions }) => (date ? [{ day: date.day, key: Query, clicks: Clicks, impressions: Impressions }] : [])), raw };
}

export async function crawlStats(key: string, siteUrl: string) {
  const { json, raw } = await call("GetCrawlStats", key, { siteUrl });
  const rows = understood(z.array(z.object({ Date: dated, CrawledPages: count, CrawlErrors: count.nullish(), InIndex: count.nullish() })), json);
  return { rows: rows.flatMap(({ Date: date, CrawledPages, CrawlErrors, InIndex }) => (date ? [{ day: date.day, crawled: CrawledPages, errors: CrawlErrors ?? null, known: InIndex ?? null }] : [])), raw };
}

/** What Bing holds of one address: when it learned of it, when it came last and what it was answered. It gives no title. Null: it said nothing. */
export async function urlInfo(key: string, siteUrl: string, url: string) {
  const { json, raw } = await call("GetUrlInfo", key, { siteUrl, url });
  const found = understood(z.object({ DiscoveryDate: z.string().nullish(), LastCrawledDate: z.string().nullish(), HttpStatus: z.number().int().nullish() }).nullable(), json);
  if (!found?.DiscoveryDate || !found.LastCrawledDate) return { info: null, raw };
  const lastCrawl = dateOf(found.LastCrawledDate)?.at ?? null;
  // Of an address it never opened Bing gives the code 0.
  return { info: { discovered: dateOf(found.DiscoveryDate)?.at ?? null, lastCrawl, status: (lastCrawl && found.HttpStatus) || null }, raw };
}

/** How many addresses may still be submitted today and this month. */
export async function submissionQuota(key: string, siteUrl: string) {
  const { json, raw } = await call("GetUrlSubmissionQuota", key, { siteUrl });
  const { DailyQuota, MonthlyQuota } = understood(z.object({ DailyQuota: count, MonthlyQuota: count }), json);
  return { day: DailyQuota, month: MonthlyQuota, raw };
}

/** The sitemaps submitted in Bing for the website, with its own word for how each stands. */
export async function feeds(key: string, siteUrl: string) {
  const { json, raw } = await call("GetFeeds", key, { siteUrl });
  const when = z.string().nullish().transform((text) => (text ? (dateOf(text)?.at ?? null) : null));
  const rows = understood(z.array(z.object({ Url: z.string(), Status: z.string().nullish(), Submitted: when, LastCrawled: when, UrlCount: count.nullish() })), json);
  return { rows: rows.map(({ Url, Status, Submitted, LastCrawled, UrlCount }) => ({ url: Url, status: Status || null, submitted: Submitted, lastCrawl: LastCrawled, urls: UrlCount ?? null })), raw };
}

/** Addresses Bing takes in one submission. */
export const MOST_AT_ONCE = 500;
/** Tells Bing that these addresses changed. No error: it took them, which is not the same as indexed. */
export const submitUrls = async (key: string, siteUrl: string, urlList: string[]) => void (await call("SubmitUrlBatch", key, {}, { siteUrl, urlList }));
