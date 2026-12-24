import { describe, expect, it } from "vitest";
import type { Answer } from "@/platform/providers/dataforseo";
import { crawlFacts, nextOf, pictureIn, readCrawl, readCrawlLinks, readCrawlPages, readLighthouse } from "./reads";

const answer = (result: unknown[], state: Answer["state"] = "done") => ({ state, result, callId: "c", rawResponseId: "r", readAt: new Date(), taskId: null }) as unknown as Answer;
const SUMMARY = { status: "no_errors", crawled: 3, most: 500, stopped: null };

describe("readLighthouse", () => {
  const result = { lighthouseVersion: "12.0.0", categories: { performance: { score: 0.874 }, accessibility: { score: 0.9, auditRefs: [{ id: "label", weight: 7 }, { id: "manual", weight: 0 }, { id: "link-name", weight: 7 }] } }, audits: { label: { score: 0, title: "Form elements have no labels", details: { items: [{ node: { snippet: "<input name=a>" } }] } }, "link-name": { score: 1 }, manual: { score: 0 }, "largest-contentful-paint": { score: 0.5, numericValue: 2500 } } };
  it("[W2.4] gives points of 100 and the times behind them", () => expect(readLighthouse(answer([result]))).toMatchObject({ version: "12.0.0", performance: 87, accessibility: 90, lcp: 2500, cls: null }));
  it("[F6] names only audits that failed and count", () => expect(readLighthouse(answer([result])).failed).toEqual([{ id: "label", title: "Form elements have no labels", count: 1, examples: ["<input name=a>"] }]));
  it("does not take a page that never opened for one with zero points", () => {
    expect(() => readLighthouse(answer([{ ...result, runtimeError: { code: "NO_FCP" } }]))).toThrow();
    expect(() => readLighthouse(answer([], "empty"))).toThrow();
    expect(readLighthouse(answer([{ ...result, categories: { performance: { score: null } } }]))).toMatchObject({ performance: null, accessibility: null });
  });
});

it("[F1.5] finds where a picture waits", () => {
  expect(pictureIn(answer([{ items: [{ image: "https://api.dataforseo.com/cdn/screenshot/1" }] }]))).toBe("https://api.dataforseo.com/cdn/screenshot/1");
  expect(pictureIn(answer([{ items: [] }]))).toBeNull();
});

describe("[Q.3] the walk through the website", () => {
  it("is refused while it is still under way", () => {
    expect(() => readCrawl(answer([{ crawl_progress: "in_progress", crawl_status: { pages_crawled: 1 } }]))).toThrow();
    expect(readCrawl(answer([{ crawl_progress: "finished", crawl_status: { max_crawl_pages: 500, pages_crawled: 3 }, domain_info: { extended_crawl_status: "forbidden_robots" } }]))).toEqual({ status: "forbidden_robots", crawled: 3, most: 500, stopped: null });
  });
  it("counts an address that is gone once, and leaves out one that refuses a machine", () => {
    const link = (to: string, status: number | null, from = "https://example.com/", type = "anchor") => ({ type, link_from: from, link_to: to, text: "x", page_to_status_code: status });
    const links = readCrawlLinks(answer([{ items: [link("https://example.com/a", 404), link("https://example.com/a", 404, "https://example.com/b"), link("https://example.com/c", 403), link("https://example.com/d", null), link("https://example.com/s.css", 404, undefined, "link")] }]));
    expect(crawlFacts(SUMMARY, [], links, false)).toMatchObject({ brokenLinks: 1, broken: [{ to: "https://example.com/a", status: 404, count: 2, from: ["https://example.com/", "https://example.com/b"] }] });
  });
  it("finds pages nobody links to and titles used twice, but not a copy that names its original", () => {
    const page = (path: string, title: string, more = {}) => ({ resource_type: "html", url: `https://example.com${path}`, status_code: 200, meta: { title }, ...more });
    const pages = readCrawlPages(answer([{ items: [page("/a", "Serwis"), page("/b", "serwis"), page("/c", "Kontakt"), page("/c?x=1", "Kontakt", { meta: { title: "Kontakt", canonical: "https://example.com/c" } }), page("/d", "Blog", { checks: { is_orphan_page: true } }), { resource_type: "image", url: "https://example.com/x.png" }] }]));
    expect(crawlFacts(SUMMARY, pages, [], false)).toMatchObject({ read: 5, orphans: ["https://example.com/d"], titles: [{ title: "Serwis", count: 2 }], repeatedTitles: 1 });
  });
  it("takes an empty list for none", () => {
    expect(readCrawlLinks(answer([], "empty"))).toEqual([]);
    expect(nextOf(answer([], "empty"))).toBeNull();
    expect(nextOf(answer([{ search_after_token: "abc" }]))).toBe("abc");
  });
});
