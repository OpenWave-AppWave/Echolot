import { z } from "zod";
import { GoogleError } from "./errors";
import { get, query } from "./http";

const LIST = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string() })).default([]) });

/** The properties the token may read. One added but never verified shows nothing. */
export async function listSites(token: string): Promise<string[]> {
  const parsed = LIST.safeParse((await get("webmasters", "/webmasters/v3/sites", token)).json);
  if (!parsed.success) throw new GoogleError("not_understood");
  return parsed.data.siteEntry.filter(({ permissionLevel }) => permissionLevel !== "siteUnverifiedUser").map(({ siteUrl }) => siteUrl);
}

function read<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new GoogleError("not_understood");
  return parsed.data;
}
const path = (property: string) => `/webmasters/v3/sites/${encodeURIComponent(property)}`;

/** The most rows Google gives at once. */
export const SEARCH_PAGE = 25_000;
const ROWS = z.object({ rows: z.array(z.object({ keys: z.array(z.string()).default([]), clicks: z.number(), impressions: z.number(), position: z.number().optional() })).default([]) });
export type SearchQuery = { startDate: string; endDate: string; dimensions: string[]; scope?: "generativeAi"; startRow: number };

/** One page of the search report: final data of web search, by the property's (Pacific) days. No rows: nothing was shown. */
export async function searchReport(token: string, property: string, question: SearchQuery) {
  const { json, raw } = await query("webmasters", `${path(property)}/searchAnalytics/query`, token, { ...question, type: "web", dataState: "final", rowLimit: SEARCH_PAGE });
  return { rows: read(ROWS, json).rows, raw };
}

const SITEMAPS = z.object({ sitemap: z.array(z.object({ path: z.string(), errors: z.coerce.number().default(0), warnings: z.coerce.number().default(0), lastDownloaded: z.string().optional(), isPending: z.boolean().default(false) })).default([]) });

export async function listSitemaps(token: string, property: string) {
  const { json, raw } = await get("webmasters", `${path(property)}/sitemaps`, token);
  return { sitemaps: read(SITEMAPS, json).sitemap, raw };
}

const INSPECTED = z.object({ inspectionResult: z.object({ indexStatusResult: z.object({ verdict: z.string().max(40), coverageState: z.string().max(200).optional(), lastCrawlTime: z.iso.datetime({ offset: true }).optional(), googleCanonical: z.string().optional() }) }) });

/** What Google's index holds of one address of the property. Asking for indexing has no API. */
export async function inspectUrl(token: string, property: string, address: string) {
  const { json, raw } = await query("inspection", "/v1/urlInspection/index:inspect", token, { inspectionUrl: address, siteUrl: property });
  return { ...read(INSPECTED, json).inspectionResult.indexStatusResult, raw };
}
