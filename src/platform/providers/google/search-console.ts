import { promisify } from "node:util";
import { gzip } from "node:zlib";
import { z } from "zod";
import { understood } from "./errors";
import { get, query } from "./http";

const LIST = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string() })).default([]) });

/** The properties the token may read. One added but never verified shows nothing. */
export async function listSites(token: string): Promise<string[]> {
  const { siteEntry } = understood(LIST, (await get("webmasters", "/webmasters/v3/sites", token)).json);
  return siteEntry.filter(({ permissionLevel }) => permissionLevel !== "siteUnverifiedUser").map(({ siteUrl }) => siteUrl);
}

const path = (property: string) => `/webmasters/v3/sites/${encodeURIComponent(property)}`;

/** The most rows Google gives at once. */
export const SEARCH_PAGE = 25_000;
const ROWS = z.object({ rows: z.array(z.object({ keys: z.array(z.string()).default([]), clicks: z.number(), impressions: z.number(), position: z.number().optional() })).default([]) });
/** `page`: an expression the address of a page must hold; nothing of other pages is asked for. */
export type SearchQuery = { startDate: string; endDate: string; dimensions: string[]; scope?: "generativeAi"; page: string; startRow: number };

/** One page of the search report: final data of web search, by the property's (Pacific) days. No rows: nothing was shown. */
export async function searchReport(token: string, property: string, { page, ...question }: SearchQuery) {
  const dimensionFilterGroups = [{ filters: [{ dimension: "page", operator: "includingRegex", expression: page }] }];
  const { json, raw } = await query("webmasters", `${path(property)}/searchAnalytics/query`, token, { ...question, dimensionFilterGroups, type: "web", dataState: "final", rowLimit: SEARCH_PAGE });
  return { rows: understood(ROWS, json).rows, raw };
}

const SITEMAPS = z.object({ sitemap: z.array(z.object({ path: z.string(), errors: z.coerce.number().default(0), warnings: z.coerce.number().default(0), lastDownloaded: z.string().optional() }).loose()).default([]) });

const pack = promisify(gzip);
/** The API has no filter: what `ofSite` refuses is dropped here, also from what is kept. */
export async function listSitemaps(token: string, property: string, ofSite: (address: string) => boolean) {
  const sitemap = understood(SITEMAPS, (await get("webmasters", `${path(property)}/sitemaps`, token)).json).sitemap.filter(({ path }) => ofSite(path));
  const body = Buffer.from(JSON.stringify({ sitemap }));
  return { sitemaps: sitemap, raw: { packed: await pack(body), bytes: body.length } };
}

const INSPECTED = z.object({ inspectionResult: z.object({ indexStatusResult: z.object({ verdict: z.string().max(40), coverageState: z.string().max(200).optional(), lastCrawlTime: z.iso.datetime({ offset: true }).optional(), googleCanonical: z.string().optional() }) }) });

/** What Google's index holds of one address of the property. Asking for indexing has no API. */
export async function inspectUrl(token: string, property: string, address: string) {
  const { json, raw } = await query("inspection", "/v1/urlInspection/index:inspect", token, { inspectionUrl: address, siteUrl: property });
  return { ...understood(INSPECTED, json).inspectionResult.indexStatusResult, raw };
}
