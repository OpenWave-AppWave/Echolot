import { z } from "zod";
import { understood } from "./errors";
import { get, query } from "./http";

const SUMMARIES = z.object({
  accountSummaries: z.array(z.object({ propertySummaries: z.array(z.object({ property: z.string().regex(/^properties\/\d+$/), displayName: z.string().default("") })).default([]) })).default([]),
  nextPageToken: z.string().optional(),
});
const STREAMS = z.object({ dataStreams: z.array(z.object({ webStreamData: z.object({ defaultUri: z.string().optional() }).optional() })).default([]) });
const PROPERTY = z.object({ timeZone: z.string().max(64), displayName: z.string().default("") });

const read = async <T>(schema: z.ZodType<T>, path: string, token: string) => understood(schema, (await get("admin", path, token)).json);

export async function listProperties(token: string) {
  const found: { property: string; name: string }[] = [];
  let next: string | undefined;
  // shortcut: at most 1000 properties of one address (5 pages of 200).
  for (let page = 0; page < 5; page++) {
    const got = await read(SUMMARIES, `/v1beta/accountSummaries?pageSize=200${next ? `&pageToken=${encodeURIComponent(next)}` : ""}`, token);
    found.push(...got.accountSummaries.flatMap(({ propertySummaries }) => propertySummaries.map(({ property, displayName }) => ({ property, name: displayName }))));
    next = got.nextPageToken;
    if (!next) break;
  }
  return found;
}

/** The addresses of the websites a property measures. The caller checks that `property` is `properties/<number>`. */
export async function webAddresses(token: string, property: string): Promise<string[]> {
  const { dataStreams } = await read(STREAMS, `/v1beta/${property}/dataStreams?pageSize=50`, token);
  return dataStreams.flatMap(({ webStreamData }) => webStreamData?.defaultUri ?? []);
}

/** One property by itself: the list may be cut, this is Google's own answer about access. */
export async function readProperty(token: string, property: string) {
  const { displayName, timeZone } = await read(PROPERTY, `/v1beta/${property}`, token);
  return { name: displayName, timeZone };
}

const REPORT = z.object({
  rows: z.array(z.object({ dimensionValues: z.array(z.object({ value: z.string() })), metricValues: z.array(z.object({ value: z.coerce.number() })) })).default([]),
  rowCount: z.number().default(0),
});
/** Small enough for one answer to stay far under what is taken from a provider, also with long addresses. */
export const REPORT_PAGE = 10_000;
/** One field that must match: a whole-value expression, or one exact value. */
export type ReportFilter = { field: string; regexp?: string; exact?: string };
export type ReportQuery = { startDate: string; endDate: string; dimensions: string[]; metrics: string[]; /** All of them must match. */ only?: ReportFilter[]; offset: number; limit: number };

const filterOf = ({ field, regexp, exact }: ReportFilter) => ({ filter: { fieldName: field, stringFilter: regexp === undefined ? { matchType: "EXACT", value: exact } : { matchType: "FULL_REGEXP", value: regexp, caseSensitive: false } } });

/** One page of a report of a property, its days in its own time zone. The caller checks that `property` is `properties/<number>`. */
export async function analyticsReport(token: string, property: string, { startDate, endDate, dimensions, metrics, only, offset, limit }: ReportQuery) {
  const { json, raw } = await query("analytics", `/v1beta/${property}:runReport`, token, {
    dateRanges: [{ startDate, endDate }],
    dimensions: dimensions.map((name) => ({ name })),
    metrics: metrics.map((name) => ({ name })),
    ...(only?.length && { dimensionFilter: { andGroup: { expressions: only.map(filterOf) } } }),
    // The largest first: what is left out of a report that is cut is what counts least.
    orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
    offset,
    limit,
  });
  const report = understood(REPORT, json);
  const rows = report.rows.map(({ dimensionValues, metricValues }) => ({ keys: dimensionValues.map(({ value }) => value), values: metricValues.map(({ value }) => value) }));
  return { rows, total: report.rowCount, raw };
}

const KEY_EVENTS = z.object({ keyEvents: z.array(z.object({ eventName: z.string().max(100) })).default([]) });

/** The events the owner of the property counts as enquiries. */
export async function listKeyEvents(token: string, property: string) {
  const { json, raw } = await get("admin", `/v1beta/${property}/keyEvents?pageSize=200`, token);
  return { keyEvents: understood(KEY_EVENTS, json).keyEvents.map(({ eventName }) => eventName), raw };
}
