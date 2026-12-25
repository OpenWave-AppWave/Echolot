import { describe, expect, it } from "vitest";
import { rangeOf } from "@/lib/ranges";
import type { Answer } from "@/platform/providers/dataforseo";
import { readPosition } from "./reading";

const OWN = [{ host: "example.pl", basePath: "" }];
const at = (rank: number, url: string) => ({ type: "organic", rank_group: rank, rank_absolute: rank + 3, url, domain: new URL(url).hostname, title: "Wynik" });
const others = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => at(from + i, `https://inny-${from + i}.example/`));
const pack = (url: string | null) => ({ type: "local_pack", rank_group: 1, rank_absolute: 1, title: "Firma", url, domain: url && new URL(url).hostname });
const answer = (items: unknown[], { state = "done", total = 12_300, pages }: { state?: string; total?: number; pages?: number } = {}) =>
  ({ callId: "c", state, reused: false, readAt: new Date(), parameters: {}, result: [{ se_results_count: total, pages_count: pages, item_types: [...new Set(items.map((one) => (one as { type: string }).type))], items }] }) as unknown as Answer<"google_results">;
const read = (...args: Parameters<typeof answer>) => readPosition(answer(...args), OWN);

describe("[G.2] a position is read from an answer that proves it", () => {
  it("our best place among the ordinary results counts, on a subdomain too, and its page is kept", () => {
    expect(read([...others(1, 3), at(4, "https://blog.example.pl/poradnik"), at(5, "https://www.example.pl/"), ...others(6, 20)])).toEqual({ rank: 4, url: "https://blog.example.pl/poradnik", otherUrls: ["https://www.example.pl/"], inPack: false, problem: null, depth: 20 });
    // A name that only ends the same is another firm.
    expect(read([...others(1, 19), at(20, "https://nie-example.pl/")])).toMatchObject({ rank: null, problem: null });
    expect([1, 3, 4, 10, 11, 20, null].map(rangeOf)).toEqual(["1-3", "1-3", "4-10", "4-10", "11-20", "11-20", "beyond"]);
  });

  it("the local pack alone is no place among the results, and is said", () => {
    expect(read([pack("https://example.pl/"), ...others(1, 20)])).toEqual({ rank: null, url: null, otherUrls: [], inPack: true, problem: null, depth: 20 });
  });

  it("outside 20 is said only of an answer that shows 20 places, or all there are", () => {
    expect(read(others(1, 20))).toMatchObject({ rank: null, problem: null });
    expect(read(others(1, 9))).toMatchObject({ problem: "cut_short", depth: 9 });
    expect(read(others(1, 6), { total: 6 })).toMatchObject({ rank: null, problem: null, depth: 6 });
    expect(read(others(1, 6), { total: 0 })).toMatchObject({ problem: "cut_short" });
    expect(read([])).toMatchObject({ problem: "cut_short", depth: 0 });
    // Both pages were read and the second held something: how far they reached is kept.
    expect(read(others(1, 14), { pages: 2 })).toMatchObject({ rank: null, problem: null, depth: 14 });
    expect(read(others(1, 9), { pages: 1 })).toMatchObject({ problem: "cut_short" });
    for (const short of [others(1, 5), []]) expect(read(short, { pages: 2 })).toMatchObject({ problem: "cut_short" });
    expect(read([], { state: "empty" })).toMatchObject({ problem: "empty", depth: null });
  });

  it("a partial answer proves the place it shows, and never the absence", () => {
    expect(read([...others(1, 6), at(7, "https://example.pl/")], { state: "partial" })).toMatchObject({ rank: 7, problem: null });
    expect(read(others(1, 20), { state: "partial" })).toMatchObject({ rank: null, problem: "partial", depth: 20 });
    expect(read([], { state: "partial" })).toMatchObject({ problem: "partial" });
  });

  it("a row that cannot be read may be ours: a gap", () => {
    expect(read([...others(1, 19), { type: "organic", rank_group: 20 }])).toMatchObject({ rank: null, problem: "not_understood" });
    expect(read([...others(1, 19), at(0.5, "https://example.pl/")])).toMatchObject({ problem: "not_understood" });
  });

  it("a website of a folder is not the whole host", () => {
    const own = [{ host: "example.pl", basePath: "/firma" }];
    expect(readPosition(answer([at(1, "https://example.pl/inna"), at(2, "https://example.pl/firma/oferta"), ...others(3, 20)]), own)).toMatchObject({ rank: 2 });
  });
});
