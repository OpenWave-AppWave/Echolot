import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Answer, EndpointName } from "@/platform/providers/dataforseo";
import { readAds, readAnchors, readBroken, readNaming, readBing, readDomains, readGap, readListings, readMentions, readNews, readPages, readPhrases, readPlaces, readPosts, readRank, readRanks, readResults, readSpam, readSummary, readTraffic, readTrend, readVideos } from "./reads";

type Item = Record<string, unknown>;
const about = { callId: "c", taskId: null, rawResponseId: "r", parameters: { load_async_ai_overview: true }, readAt: null, reused: false, confirmed: "result" } as const;
const given = <K extends EndpointName>(endpoint: K, change: (first: Item & { items: Item[] }) => object = () => ({})): Answer<K> => {
  const { result } = JSON.parse(readFileSync(`src/test/dataforseo/fixtures/${endpoint}.json`, "utf8")) as { result: (Item & { items: Item[] })[] };
  return { ...about, endpoint, state: "done", result: [{ ...result[0], ...change(result[0]) }, ...result.slice(1)] };
};
const empty = <K extends EndpointName>(endpoint: K): Answer<K> => ({ ...about, endpoint, state: "empty", reason: "no_results" });

describe("[W4a] an empty database is a state of its own", () => {
  it("never turns into a zero", () => {
    expect(readRank(empty("site_rank"))).toBeNull();
    expect(readSummary(empty("links_summary"))).toBeNull();
    expect(readMentions(empty("brand_mentions"))).toBeNull();
    expect(readMentions(given("brand_mentions", () => ({ total_count: 0 })))).toBeNull();
    expect(readPhrases(empty("site_phrases"))).toEqual([]);
    expect(readResults(empty("google_results"))).toMatchObject({ total: null, organic: [], maps: [] });
  });
  it("reads ranges, pages, months and phrases of competitors", () => {
    expect(readRank(given("site_rank"))).toEqual({ first3: 1, first10: 3, to20: 4, phrases: 14, visits: 38.4 });
    expect(readPages(given("site_pages")).map(({ phrases }) => phrases)).toEqual([9, 5]);
    expect(readTraffic(given("sites_traffic"))[0].months).toHaveLength(12);
    expect(readTraffic(given("sites_traffic"))[0].months[0]).toEqual({ month: "2026-01", visits: 21, phrases: 11 });
    expect(readGap(given("phrase_gap"))[0]).toEqual({ phrase: "serwis ekspresów cennik", volume: 210, intent: "commercial", rank: 4, url: "https://rywal.example/cennik" });
  });
  it("rows that cannot be read are no empty answer", () => {
    expect(() => readGap(given("phrase_gap", () => ({ items: [{ odd: 1 }] })))).toThrow("not_understood");
    expect(() => readMentions(given("brand_mentions", () => ({ total_count: "many" })))).toThrow("not_understood");
  });
});

describe("[W4b] the page of results", () => {
  it("keeps what is not known apart from what is not there", () => {
    const read = readResults(given("google_results"));
    expect(read.organic!.length).toBeGreaterThan(0);
    expect(read.organic!.every(({ host, rank }) => host.includes(".") && rank > 0)).toBe(true);
    expect(readResults({ ...given("google_results", () => ({ items: [], item_types: ["local_pack"] })) }).maps).toBeNull();
  });
  it("a result without a whole address leads nowhere, so it is left out", () => {
    const bare = readResults(given("google_results", ({ items }) => ({ items: items.map((item) => (item.type === "organic" ? { ...item, url: "firma.example/x" } : item)) })));
    expect(bare.organic).toEqual([]);
  });
  it("[W.T] cuts long text so that the database can store it", () => {
    const long = readResults(given("google_results", ({ items }) => ({ items: items.map((item) => (item.type === "organic" ? { ...item, title: `${"a".repeat(299)}😀\0` } : item)) })));
    expect(long.organic![0].title).toHaveLength(300);
    expect(long.organic![0].title!.isWellFormed()).toBe(true);
  });
  it("reads Bing", () => expect(readBing(given("bing_results")).organic.length).toBeGreaterThan(0));
});

describe("[W4d] links without noise", () => {
  it("counts domains whose links look clean, up to 30, and says when there may be more", () => {
    expect(readDomains(given("links_domains"))).toMatchObject({ domains: 3, isWhole: true });
    expect(readDomains(given("links_domains", () => ({ total_count: 4000 }))).isWhole).toBe(false);
    // One without a score is neither clean nor counted as if it were.
    expect(readDomains(given("links_domains", ({ items }) => ({ items: items.map((item, i) => (i ? item : { ...item, backlinks_spam_score: null })) })))).toMatchObject({ domains: 2, isWhole: false });
    expect(JSON.stringify(readSummary(given("links_summary")))).not.toMatch(/340|46|41/);
  });
  it("names places where two competitors stand and none that looks like spam", () => {
    expect(readPlaces(given("links_places"))).toMatchObject({ places: [{ host: "katalog-uslug.example", firms: 2 }], isWhole: true });
  });
  it("reads anchors, ranks and spam of everybody", () => {
    // Spam is left out, and nobody who wrote a page is kept.
    expect(readBroken(given("links_broken"))).toEqual([{ url: "https://poradnik.example/najlepsze-serwisy", to: "https://kowalski.example/stary-cennik" }]);
    expect(readNaming(given("brand_pages"))).toEqual([{ url: "https://gazeta.example/kawa-w-biurze", title: "Kto naprawi ekspres w biurze" }]);
    expect(readAnchors(given("links_anchors"))[0]).toEqual({ anchor: "Serwis Kowalski", domains: 18 });
    expect(readRanks(given("links_ranks"))).toHaveLength(2);
    expect(readSpam(given("links_spam"))[1]).toEqual({ host: "rywal.example", spam: 5 });
  });
});

describe("[W4e] listings, mentions, films and advertisements", () => {
  it("reads one listing once, and what it lacks", () => {
    const { listings } = readListings(given("listings", ({ items }) => ({ items: [items[0], items[0], { title: "Inny", cid: "2" }], total_count: 3, items_count: 3 })));
    expect(listings).toHaveLength(2);
    expect(listings[0]).toMatchObject({ title: "Serwis Kowalski", host: "example.com", city: "Kraków", categoryId: "coffee_machine_repair", at: [50.05, 19.93], reviews: 120, hasHours: true, hasDescription: true });
    expect(listings[1]).toMatchObject({ host: null, phone: null, reviews: null, hasHours: false });
  });
  it("[F8.11] reads mentions and their months", () => {
    expect(readMentions(given("brand_mentions"))).toMatchObject({ count: 14, tone: { positive: 6, negative: 1 }, hosts: [{ host: "portal-miasta.example", count: 5 }, {}, {}] });
    expect(readTrend(given("brand_trend"))).toHaveLength(12);
  });
  it("reads films and advertisements", () => {
    expect(readVideos(given("video_results"))[0]).toMatchObject({ channel: "Kawa w domu", views: 41000 });
    expect(readAds({ ...given("ads"), readAt: READ })).toEqual({ count: 2, isWhole: true, recent: 1, first: "2025-03-10", last: "2026-12-22" });
    expect(readAds(empty("ads"))).toEqual({ count: 0, isWhole: true, recent: 0, first: null, last: null });
  });
});

const READ = new Date("2026-12-23T09:00:00Z");
describe("[J.4] how the competitors promote themselves", () => {
  it("counts advertisements shown in the last 30 days, and forty of them are at least forty", () => {
    const ads = (lastShown: string[]) => readAds({ ...given("ads", ({ items }) => ({ items: lastShown.map((day) => ({ ...items[0], last_shown: `${day} 00:00:00 +00:00` })) })), readAt: READ });
    expect(ads(["2026-11-22", "2026-11-23", "2026-12-23"])).toMatchObject({ count: 3, recent: 2, isWhole: true });
    expect(ads(Array.from({ length: 40 }, () => "2026-12-20"))).toMatchObject({ recent: 40, isWhole: false });
  });
  const press = (change: (items: Item[]) => unknown[] = (items) => items, depth = 10) => readNews({ ...given("google_news", ({ items }) => ({ items: change(items) })), parameters: { depth }, readAt: READ });
  it("keeps articles of the last three months, the newest first, whatever the provider sent", () => {
    expect(press()).toMatchObject({ articles: [{ at: "2026-12-21T09:00:00.000Z", host: "kronika-rzemiosla.example", url: "https://kronika-rzemiosla.example/artykul-1" }, { host: "gazeta-przyklad.example" }], isWhole: true });
    const on = (timestamp: string) => press((items) => [{ ...items[0], timestamp }]).articles.length;
    expect([on("2026-09-23 09:00:00 +00:00"), on("2026-09-23 08:59:00 +00:00")]).toEqual([1, 0]);
    // Several that stand in one block count one by one.
    expect(press((items) => [{ type: "top_stories", items }]).articles).toHaveLength(2);
  });
  it("is not whole when it is cut, partial, empty, or holds an article without a date", () => {
    expect(press((items) => Array.from({ length: 10 }, () => items[0])).isWhole).toBe(false);
    expect(readNews({ ...given("google_news"), parameters: { depth: 10 }, state: "partial", result: [{ items: [] }] }).isWhole).toBe(false);
    expect(readNews(empty("google_news"))).toEqual({ articles: [], isWhole: false });
    expect(press(([one, ...rest]) => [{ ...one, timestamp: null }, ...rest])).toMatchObject({ articles: [{ host: "gazeta-przyklad.example" }], isWhole: false });
    expect(() => press(() => [{ type: "news_search" }])).toThrow("not_understood");
  });
  it("reads the posts of a listing without who wrote them", () => {
    const read = readPosts({ ...given("business_updates"), parameters: { depth: 10 } });
    expect(read).toEqual({ posts: [{ at: "2026-12-21T09:00:00.000Z", text: "Od stycznia przyjmujemy ekspresy także w soboty.", url: "https://maps.example/posts/1" }, expect.objectContaining({ at: "2026-11-05T09:00:00.000Z" })], isWhole: true });
    expect(readPosts(empty("business_updates")).posts).toEqual([]);
  });
});
it("[J.8] a link that looks like spam is not counted, and the number of all links is not kept", () => {
  const read = readDomains(given("links_domains", ({ items }) => ({ total_count: 987, items: items.map((item, i) => ({ ...item, backlinks_spam_score: [30, 31, 2, 74][i] })) })));
  expect(read).toMatchObject({ domains: 2, hosts: ["izba-przyklad.example", "blog-o-kawie.example"], isWhole: false });
  expect(JSON.stringify(read)).not.toMatch(/987|portal-miasta/);
});
