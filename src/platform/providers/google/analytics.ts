import { z } from "zod";
import { GoogleError } from "./errors";
import { get } from "./http";

const SUMMARIES = z.object({
  accountSummaries: z.array(z.object({ propertySummaries: z.array(z.object({ property: z.string().regex(/^properties\/\d+$/), displayName: z.string().default("") })).default([]) })).default([]),
  nextPageToken: z.string().optional(),
});
const STREAMS = z.object({ dataStreams: z.array(z.object({ webStreamData: z.object({ defaultUri: z.string().optional() }).optional() })).default([]) });
const PROPERTY = z.object({ timeZone: z.string().max(64), displayName: z.string().default("") });

async function read<T>(schema: z.ZodType<T>, path: string, token: string): Promise<T> {
  const parsed = schema.safeParse(await get("admin", path, token));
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
