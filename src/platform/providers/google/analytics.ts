import { z } from "zod";
import { GoogleError } from "./errors";
import { get, query } from "./http";

const SUMMARIES = z.object({
  accountSummaries: z.array(z.object({ propertySummaries: z.array(z.object({ property: z.string().regex(/^properties\/\d+$/), displayName: z.string().default("") })).default([]) })).default([]),
  nextPageToken: z.string().optional(),
});
const STREAMS = z.object({ dataStreams: z.array(z.object({ webStreamData: z.object({ defaultUri: z.string().optional() }).optional() })).default([]) });
const PROPERTY = z.object({ timeZone: z.string().max(64), displayName: z.string().default("") });

async function read<T>(schema: z.ZodType<T>, path: string, token: string): Promise<T> {
  const parsed = schema.safeParse((await get("admin", path, token)).json);
  if (!parsed.success) throw new GoogleError("not_understood");
  return parsed.data;
}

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
export const REPORT_PAGE = 100_000;
export type ReportQuery = { startDate: string; endDate: string; dimensions: string[]; metrics: string[]; /** One field that must match: a whole-value expression, or one exact value. */ only?: { field: string; regexp?: string; exact?: string }; offset: number };

/** One page of a report of a property, its days in its own time zone. The caller checks that `property` is `properties/<number>`. */
export async function analyticsReport(token: string, property: string, { startDate, endDate, dimensions, metrics, only, offset }: ReportQuery) {
  const stringFilter = only && (only.regexp === undefined ? { matchType: "EXACT", value: only.exact } : { matchType: "FULL_REGEXP", value: only.regexp, caseSensitive: false });
  const { json, raw } = await query("analytics", `/v1beta/${property}:runReport`, token, {
    dateRanges: [{ startDate, endDate }],
    dimensions: dimensions.map((name) => ({ name })),
    metrics: metrics.map((name) => ({ name })),
    ...(only && { dimensionFilter: { filter: { fieldName: only.field, stringFilter } } }),
    offset,
    limit: REPORT_PAGE,
  });
  const parsed = REPORT.safeParse(json);
  if (!parsed.success) throw new GoogleError("not_understood");
  const rows = parsed.data.rows.map(({ dimensionValues, metricValues }) => ({ keys: dimensionValues.map(({ value }) => value), values: metricValues.map(({ value }) => value) }));
  return { rows, total: parsed.data.rowCount, raw };
}

const KEY_EVENTS = z.object({ keyEvents: z.array(z.object({ eventName: z.string().max(100) })).default([]) });

/** The events the owner of the property counts as enquiries. */
export async function listKeyEvents(token: string, property: string) {
  return (await read(KEY_EVENTS, `/v1beta/${property}/keyEvents?pageSize=200`, token)).keyEvents.map(({ eventName }) => eventName);
}
