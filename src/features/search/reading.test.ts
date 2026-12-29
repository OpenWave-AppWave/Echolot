import { describe, expect, it } from "vitest";
import { rangeOf } from "@/lib/ranges";
import type { Answer } from "@/platform/providers/dataforseo";
import type { Known } from "./listing";
import { firmsOn, readOnMap, readPosition, topOf } from "./reading";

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

describe("[G.5] a place in Maps is read only of a listing that is known to be ours", () => {
  const pin = (rank: number, more: object = {}) => ({ type: "maps_search", rank_group: rank, rank_absolute: rank, title: "Inna firma", cid: `90${rank}`, place_id: `obcy-${rank}`, domain: null, url: null, phone: null, address: null, address_info: null, ...more });
  const pins = (to: number, ours: Record<number, object> = {}) => Array.from({ length: to }, (_, i) => pin(i + 1, ours[i + 1]));
  const KNOWN: Known = { ids: new Set(["77", "nasze-miejsce"]), own: OWN, phones: ["+48 123 456 789"], addresses: ["Długa 5, Kraków"] };
  const map = (items: unknown[], about: Parameters<typeof answer>[1] = { total: 0 }, known = KNOWN) => readOnMap(answer(items, about) as unknown as Answer<"google_maps">, known);

  it("by its cid or place_id, whatever its name; the best of ours counts, and an advertisement is no place", () => {
    const paid = { type: "maps_paid_item", rank_group: 1, rank_absolute: 1, title: "Firma", domain: "example.pl" };
    expect(map([paid, ...pins(24, { 4: { cid: "77" }, 9: { cid: null, place_id: "nasze-miejsce" } })])).toEqual({ rank: 4, url: "https://www.google.com/maps?cid=77", otherUrls: ["https://www.google.com/maps/place/?q=place_id:nasze-miejsce"], inPack: null, problem: null, depth: 24 });
    expect(map(pins(24, { 3: { title: "Firma" } }), undefined, { ...KNOWN, ids: new Set() })).toMatchObject({ rank: null, problem: null });
  });

  it("without the identifier, by our website, or by phone and address together, never by one of the two", () => {
    const known = { ...KNOWN, ids: new Set<string>() };
    expect(map(pins(24, { 2: { url: "http://www.example.pl/kontakt" } }), undefined, known)).toMatchObject({ rank: 2 });
    expect(map(pins(24, { 5: { phone: "123 456 789", address: "ul. Długa 5, 31-147 Kraków" } }), undefined, known)).toMatchObject({ rank: 5 });
    expect(map(pins(24, { 6: { address: "Długa 5, Kraków" } }), undefined, known)).toMatchObject({ rank: null, problem: null });
    // A website in a folder of a shared host says nothing about the other folders.
    const folder = { ...known, own: [{ host: "example.pl", basePath: "/firma" }] };
    expect(map(pins(24, { 2: { domain: "example.pl", url: "https://example.pl/firma" } }), undefined, folder)).toMatchObject({ rank: 2 });
    expect(map(pins(24, { 2: { domain: "example.pl", url: "https://example.pl/inna" } }), undefined, folder)).toMatchObject({ rank: null, problem: null });
    // Our phone without an address, or only the shared host: it may be ours, so neither a place nor an absence is said.
    for (const [ours, firm] of [[{ phone: "123 456 789" }, known], [{ domain: "example.pl" }, folder]] as const) expect(map(pins(24, { 2: ours }), undefined, firm)).toMatchObject({ rank: null, problem: "unsure_listing" });
  });

  it("outside 20 is said only when 20 places were read; the 21st is outside", () => {
    expect(map(pins(24))).toMatchObject({ rank: null, problem: null, depth: 24 });
    expect(map(pins(24, { 21: { cid: "77" } }))).toMatchObject({ rank: null, url: null, problem: null });
    // A small city: a whole map of 14 firms says that we are not among 14, so bad days count like good ones.
    expect(map(pins(14))).toMatchObject({ rank: null, problem: null, depth: 14 });
    expect(map(pins(8))).toMatchObject({ rank: null, problem: "cut_short", depth: 8 });
    expect(map(pins(8), { total: 8 })).toMatchObject({ rank: null, problem: null, depth: 8 });
    expect(map(pins(12, { 12: { cid: "77" } }), { state: "partial" })).toMatchObject({ rank: 12, problem: null });
    expect(map(pins(24), { state: "partial" })).toMatchObject({ rank: null, problem: "partial" });
    expect(map([], { state: "empty" })).toMatchObject({ problem: "empty", depth: null });
  });

  it("a firm that cannot be told apart may be ours: a gap", () => {
    for (const odd of [{ cid: null, place_id: null }, { rank_group: "3" }]) expect(map(pins(24, { 3: odd }))).toMatchObject({ rank: null, problem: "not_understood" });
    // One that stands below us, or beyond 20, changes nothing of what is known.
    expect(map(pins(30, { 2: { cid: "77" }, 25: { cid: null, place_id: null } }))).toMatchObject({ rank: 2, problem: null });
    expect(firmsOn(answer(pins(3, { 2: { cid: "7/../x", place_id: "a&b" } })) as unknown as Answer<"google_maps">).firms[1].url).toBe("https://www.google.com/maps/place/?q=place_id:a%26b");
  });
});

describe("[J.2] who else stands in the same results", () => {
  const paid = (domain: string) => ({ type: "paid", rank_group: 1, rank_absolute: 1, domain, url: `https://${domain}/oferta`, title: "Reklama" });
  it("keeps the best place of each website within the twenty, and who paid", () => {
    expect(topOf(answer([paid("www.rywal.example"), paid("rywal.example"), at(1, "https://rywal.example/a"), at(2, "https://www.rywal.example/b"), at(3, "https://drugi.example/"), at(21, "https://daleki.example/")]))).toEqual({ organic: { "rywal.example": 1, "drugi.example": 3 }, paid: ["rywal.example"] });
    expect(topOf(answer([]))).toEqual({ organic: {}, paid: [] });
  });
  it("says nothing of an answer that cannot be read", () => expect(topOf(answer([{ type: "organic", rank_group: "first" }]))).toBeNull());
});
