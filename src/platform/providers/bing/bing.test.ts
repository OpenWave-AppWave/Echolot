import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { netDate, NEVER, startFakeBing } from "@/test/bing/server";
import { crawlStats, dateOf, feeds, submissionQuota, submitUrls, urlInfo, userSites, weeklyStats } from ".";

const KEY = "invented-bing-key";
const SITE = "https://www.kowalski.example/";
let fake: Awaited<ReturnType<typeof startFakeBing>>;
beforeAll(async () => {
  fake = await startFakeBing();
});
beforeEach(() => {
  vi.stubEnv("BING_TEST_URL", fake.url);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
  fake.control({ reset: true });
});
afterAll(() => fake.close());

it("[F9.5] a date of Bing is the day of its own zone, and the first year is never", () => {
  // Late on the 14th in Bing's zone is already the 15th in UTC.
  expect(dateOf(`/Date(${Date.parse("2026-12-15T05:00:00Z")}-0800)/`)).toEqual({ at: new Date("2026-12-15T05:00:00Z"), day: "2026-12-14" });
  expect(dateOf(`/Date(${Date.parse("2026-12-14T23:00:00Z")}+0200)/`)?.day).toBe("2026-12-15");
  expect(dateOf(`/Date(${Date.parse("2026-12-14T23:00:00Z")})/`)?.day).toBe("2026-12-14");
  expect(dateOf(NEVER)).toBeNull();
  for (const text of ["", "2026-12-14", "/Date(x)/", "/Date(99999999999999999)/"]) expect(() => dateOf(text), text).toThrow("not_understood");
});

it("[F8.4] what Bing says of an address is kept as it said it; it gives no title", async () => {
  fake.control({ unknown: ["/nowa"], unvisited: ["/oferta"], broken: ["/stara"], silent: ["/cicho"] });
  const said = async (path: string) => (await urlInfo(KEY, SITE, `${SITE}${path}`)).info;
  expect(await said("nowa")).toEqual({ discovered: null, lastCrawl: null, status: null });
  expect(await said("oferta")).toEqual({ discovered: new Date("2026-12-01T08:00:00Z"), lastCrawl: null, status: null });
  expect(await said("stara")).toMatchObject({ status: 404 });
  expect(await said("")).toEqual({ discovered: new Date("2026-11-02T08:00:00Z"), lastCrawl: new Date("2026-12-18T08:00:00Z"), status: 200 });
  expect(await said("cicho")).toBeNull();
  // Without one of the dates nobody can say that Bing does not know the address.
  fake.control({ answers: { GetUrlInfo: { LastCrawledDate: netDate("2026-12-01"), HttpStatus: 200 } } });
  expect(await said("")).toBeNull();
});

it("[F8.4] the submitted sitemaps are read in Bing's words, and addresses are submitted under the website they belong to", async () => {
  expect((await feeds(KEY, SITE)).rows).toEqual([{ url: `${SITE}sitemap.xml`, status: "Success", submitted: new Date("2026-11-02T08:00:00Z"), lastCrawl: new Date("2026-12-17T08:00:00Z"), urls: 14 }]);
  fake.control({ answers: { GetFeeds: [{ Url: `${SITE}nowa.xml`, Status: "", Submitted: netDate("2026-12-20"), LastCrawled: NEVER }] } });
  expect((await feeds(KEY, SITE)).rows).toMatchObject([{ status: null, lastCrawl: null, urls: null }]);
  expect((await submitUrls(KEY, SITE, [`${SITE}cennik`, `${SITE}oferta`])).code).toBeNull();
  expect(fake.asked.at(-1)).toBe(`POST SubmitUrlBatch ${SITE} ${SITE}cennik ${SITE}oferta`);
});

it("[F8.4] only the documented empty answer means that Bing took a submission; every answer is kept with its status and without the key", async () => {
  const submit = async (key = KEY) => {
    const { code, raw } = await submitUrls(key, SITE, [SITE]);
    return { code, kept: raw && JSON.parse(gunzipSync(raw.packed).toString()) };
  };
  expect(await submit()).toEqual({ code: null, kept: { status: 200, body: '{"d":null}' } });
  for (const d of [{}, "", 0, false, []]) {
    fake.control({ answers: { SubmitUrlBatch: d } });
    expect(await submit(), JSON.stringify(d)).toMatchObject({ code: "not_understood", kept: { status: 200 } });
  }
  // An answer that repeats what it was asked with.
  fake.control({ answers: { SubmitUrlBatch: `no such address: ?apikey=${KEY}` } });
  expect((await submit()).kept.body).toBe('{"d":"no such address: ?apikey=[key]"}');
  expect(await submit("made-anew")).toMatchObject({ code: "bing_key_refused", kept: { status: 400 } });
  fake.control({ reset: true, breaks: true });
  expect(await submit()).toEqual({ code: "no_answer", kept: null });
});

it.each([
  [3, "bing_key_refused", true], [13, "bing_no_access", true], [14, "bing_no_access", true],
  [4, "too_many", false], [5, "too_many", false], [2, "provider_error", false], [8, "not_understood", false],
])("[F1.2] error %i of Bing is %s, and carries neither the key nor the address", async (error, code, auth) => {
  fake.control({ error });
  const refused = await weeklyStats(KEY, SITE, "query").catch((one: unknown) => one);
  expect(refused).toMatchObject({ code, auth });
  expect(`${(refused as Error).stack} ${JSON.stringify(refused)}`).not.toMatch(/invented-bing-key|apikey/);
});

it("[F9.5] an answer in another shape is an error, not a zero", async () => {
  fake.control({ answers: { GetQueryStats: [{ Query: "x" }], GetUrlSubmissionQuota: {}, GetCrawlStats: "none", GetUserSites: null } });
  for (const read of [weeklyStats(KEY, SITE, "query"), submissionQuota(KEY, SITE), crawlStats(KEY, SITE), userSites(KEY)]) await expect(read).rejects.toThrow("not_understood");
});

it("[F1.2] a server that does not answer is said without the address", async () => {
  vi.stubEnv("BING_TEST_URL", "http://127.0.0.1:9");
  const failed = (await userSites(KEY).catch((one: unknown) => one)) as Error;
  expect(failed.message).toBe("not_sent");
  expect(`${failed.stack}`).not.toContain(KEY);
});
