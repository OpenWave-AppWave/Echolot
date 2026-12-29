import { describe, expect, it } from "vitest";
import { rangeOf } from "@/lib/ranges";
import { CANDIDATE_CODES, INDEX_CODES, OUTSIDE_SETTLED_BY } from "../codes";
import type { BingCopies, CopyState } from "@/platform/db/bing-pages";
import type { BusinessType } from "@/platform/db/schema";
import en from "../../../../messages/en.json";
import { candidateChecks, candidateVerdict, indexChecks, indexVerdict, mainKind, nowhereOf, phraseCounts, placesOn, reviewsOf } from "./checks";
import { judgedOf } from "../judged";
import type { Category, Listing, Outside, Part, Result, Results } from "./material";
import type { HostType } from "./page-kind";
import type { Said, TitleState } from "./titles";

const at = new Date("2026-12-24T10:00:00Z");
const part = <T,>(facts: T, more: object = {}): NonNullable<Part<T>> => ({ facts, isEmpty: false, problem: null, rawId: "raw", at, ...more });
const refused = (problem: string): NonNullable<Part<never>> => ({ facts: null, isEmpty: false, problem, rawId: null, at });
const hit = (rank: number, url: string, title: string | null = null, text: string | null = null): Result => ({ rank, url, host: new URL(url).host.replace(/^www\./, ""), title, text });
const results = (organic: Result[] | null, more: Partial<Results> = {}): Results => ({ total: organic?.length ?? null, organic, overview: false, sources: [], maps: [], panel: [], questions: [], ...more });
/** Ten results of other firms' offers. */
const offers = (without: number[] = []) => Array.from({ length: 10 }, (_, i) => i + 1).filter((rank) => !without.includes(rank)).map((rank) => hit(rank, `https://firma${rank}.example/oferta`));
const listing = (more: Partial<Listing> = {}): Listing => ({ id: "1", title: "Wzór", host: "wzor.example", phone: "+48 123 456 789", street: "Długa 5", city: "Kraków", category: "Serwis", categoryId: "serwis", more: [], at: [50, 20], rating: 4.8, reviews: 60, hasDescription: true, hasHours: true, isClaimed: true, ...more });
const listings = (...all: Listing[]) => part({ listings: all, isWhole: true });
const around = (reviews: number[], more: Partial<Category> = {}) => part({ category: "Serwis", radius: 20, city: "Kraków", isWhole: true, others: reviews.length, reviews, ...more });
const phrases = (all: (Results | null)[]) => all.map((facts, i) => ({ phrase: `fraza ${i + 1}`, got: facts && part(facts) }));
const times = (count: number, one: Results | null) => Array.from({ length: count }, () => one);
const own = (rank: number) => results([...offers([rank]), hit(rank, "https://wzor.example/oferta")]);
const said = (state: TitleState, by = "google"): Said => ({ url: "https://wzor.example/", by, said: "Tytuł", today: "Wzór", state, gone: state === "old" ? ["2019"] : [], rawId: "page" });
const cited = (more: object = {}) => part({ total: 5, partly: false, cited: 0, isCapped: false, unlisted: [], kinds: { offer: 2 }, named: [], ...more });
const facts = (more: object = {}) => ({ entities: [], profiles: [], outside: [], ...more }) as unknown as NonNullable<Outside["pages"][number]["facts"]>;
const site = (more: object = {}) => ({ address: "https://wzor.example/", host: "wzor.example", kind: "home", facts: facts(more), rawId: "page" });

/** A local firm in good order: found for every phrase, one listing above the median, today's titles in Google. */
const good = (more: Partial<Outside> = {}): Outside => ({
  us: { own: [{ host: "wzor.example", basePath: "" }], names: ["Wzór"], phones: ["123456789"], addresses: ["ul. Długa 5, Kraków"], city: "Kraków", brand: "Wzór", country: "PL", language: "pl", rivals: [], site: {} as Outside["us"]["site"] },
  businessType: "local_service",
  phrases: phrases(times(8, own(3))),
  brand: part(results([hit(1, "https://wzor.example/", "Wzór")], { maps: [{ title: "Inna firma", host: "inny.example", cid: "1" }] })), brandService: part(results([hit(1, "https://wzor.example/", "Wzór")])), site: part(results([hit(1, "https://wzor.example/", "Wzór")], { total: 7 })), bing: part({ organic: [] }), inBing: null,
  titles: part({ said: [said("current")], named: 1 }), cited: cited(), visits: [], pages: [site()],
  own: listings(listing()), named: listings(listing()), category: around([10, 20, 30, 40, 50]),
  rank: part({}), ranked: part({ phrases: [] }), strongest: null, traffic: null, gaps: [], summary: null, clean: null, gained: null, lost: null, anchors: null, ranks: null, spam: null, places: null, broken: null, naming: null, mentions: null, trend: null, films: [], firms: [], types: new Map(), strangers: new Set(), ...more,
});
const index = (m: Outside) => Object.fromEntries(indexChecks(m).map((one) => [one.code, one]));
const candidate = (m: Outside) => Object.fromEntries(candidateChecks(m).map((one) => [one.code, one]));
const first = (m: Outside) => indexVerdict(indexChecks(m));
const second = (m: Outside) => candidateVerdict(m, candidateChecks(m));

describe("[W4c] [W4.G] stage 1", () => {
  it("is never said to work while nobody has looked into Bing", () => {
    expect(first(good())).toEqual({ verdict: "needs_access", first: "bing_current" });
    // A page seen in the provider's Bing changes nothing.
    const seen = good({ bing: part({ organic: [hit(1, "https://wzor.example/")] }) });
    expect(index(seen).bing_seen).toMatchObject({ state: "note", details: { inBing: 1 } });
    expect(first(seen)).toEqual(first(good()));
  });
  const copy = (state: CopyState, more: Partial<BingCopies[number]> = {}): BingCopies[number] => ({ pageId: "1", address: "/oferta", kind: "offer", state, said: "Tytuł", today: "Wzór", reading: null, copied: null, ...more });
  // Nobody cites a page here, so one is made up.
  const connected = (...inBing: BingCopies) => good({ bing: null, inBing, titles: part({ said: [said("current"), said("current", "chatgpt")], named: 2 }), cited: cited({ cited: 1, named: [{ url: "https://wzor.example/x", by: ["chatgpt"], answers: 1 }] }), visits: [{ url: "https://wzor.example/x", status: 200, moved: false, isStudied: false, rawId: "x" }] });
  it("[W4c] [F8.G] [F8.4] works only when Bing shows today's title for every offer page", () => {
    expect(first(connected(copy("current"), copy("current", { address: "/cennik", kind: "pricing" }), copy("untold", { address: "/", kind: "home" })))).toEqual({ verdict: "works", first: null });
    for (const m of [connected(copy("current"), copy("untold", { address: "/cennik", kind: "pricing" })), connected(copy("other")), connected(), connected(copy("current", { address: "/", kind: "home" }))]) {
      expect(index(m).bing_current.state).toBe("unknown");
      expect(first(m)).toEqual({ verdict: "partial", first: "bing_current" });
    }
    // Without citations there is no third point, and still nothing wrong.
    expect(first({ ...connected(copy("current")), cited: cited(), titles: part({ said: [said("current")], named: 1 }) })).toEqual({ verdict: "partial", first: "cited_title_old" });
  });
  it("[W4c] [F8.4] an old copy in Bing is a flaw, with the answer of Bing behind it when that proves it", () => {
    const old = connected(copy("old", { reading: { rawResponseId: "bing-raw", readAt: at } }), copy("current", { address: "/cennik", kind: "pricing" }));
    expect(index(old).bing_current).toMatchObject({ state: "wrong", rawId: "bing-raw", routes: ["/oferta"], details: { titles: ["„Tytuł” → „Wzór”"] } });
    expect(first(old)).toEqual({ verdict: "partial", first: "bing_current" });
    expect(index(connected(copy("old"))).bing_current.rawId).toBeNull();
    // The bought reading is left out once Bing itself is asked.
    expect(index(old)).not.toHaveProperty("bing_seen");
  });
  it("is a gap only when all three questions were answered and none shows the website", () => {
    const none = part(results([hit(1, "https://inny.example/")]));
    const nowhere = { site: part(results([])), brand: none, brandService: part(none.facts!, { rawId: "raw-2" }), phrases: phrases(times(8, results(offers()))) };
    expect(first(good(nowhere))).toEqual({ verdict: "gap", first: "google_missing" });
    expect(first(good({ ...nowhere, brand: null }))).toEqual({ verdict: null, first: null });
    expect(first(good({ ...nowhere, brand: part(results(null)) }))).toEqual({ verdict: null, first: null });
    expect(index(good({ ...nowhere, phrases: phrases([own(14)]) })).google_missing.state).toBe("good");
  });
  it("an old title is a flaw, one that Google wrote from the page itself is a note, and none that agrees gives no verdict", () => {
    const with_ = (...states: TitleState[]) => good({ titles: part({ said: states.map((state) => said(state)), named: states.length }) });
    expect(first(with_("current", "old"))).toEqual({ verdict: "partial", first: "google_title_old" });
    expect(index(with_("current", "old")).google_title_old).toMatchObject({ state: "wrong", details: { titles: ["„Tytuł” → „Wzór”"], gone: ["2019"], compared: 2, of: 2 } });
    expect(first(with_("current", "rewritten")).verdict).toBe("needs_access");
    expect(index(with_("rewritten")).google_title_old.state).toBe("note");
    expect(first(with_("rewritten")).verdict).toBeNull();
    expect(first(with_("unknown")).verdict).toBeNull();
    expect(first(good({ titles: part({ said: [said("current"), said("old", "chatgpt")], named: 2 }) }))).toEqual({ verdict: "partial", first: "cited_title_old" });
  });
  it("[O.8] a cited address that is gone is a flaw, one that failed for a while is not known", () => {
    const with_ = (status: number | null, more = {}, isStudied = false) => good({ cited: cited({ cited: 1, named: [{ url: "https://wzor.example/x", by: ["chatgpt", "gemini"], answers: 3 }], unlisted: ["https://wzor.example/x"], ...more }), visits: [{ url: "https://wzor.example/x", status, moved: false, isStudied, rawId: "gone" }] });
    for (const status of [404, 410]) {
      expect(index(with_(status)).cited_gone).toMatchObject({ state: "wrong", rawId: "gone", routes: ["https://wzor.example/x"], details: { platforms: ["chatgpt", "gemini"], answers: 3 } });
      expect(first(with_(status))).toEqual({ verdict: "partial", first: "cited_gone" });
      // What is gone does not belong in a sitemap.
      expect(index(with_(status)).cited_unlisted.state).toBe("good");
    }
    for (const status of [null, 403, 429, 503]) expect(index(with_(status)).cited_gone.state).toBe("unknown");
    // The stage about bots already asks to add a studied page to the sitemap: one work, one task.
    expect(index(with_(200, {}, true)).cited_unlisted.state).toBe("note");
    expect(index(with_(200)).cited_unlisted).toMatchObject({ state: "wrong", routes: ["https://wzor.example/x"] });
    expect(index(with_(200, { partly: true })).cited_unlisted).toMatchObject({ state: "unknown", routes: [] });
    expect(index(with_(200, { isCapped: true })).cited_gone.state).toBe("unknown");
  });
});

describe("[U.1] Google holds nothing of a website only when two searches with its name were read whole", () => {
  const other = [hit(1, "https://inny.example/")];
  /** A website Google does not know: its address is answered with nothing, its name with other firms. */
  const unknown = (more: Partial<Outside> = {}) => good({ site: part(results([]), { asked: "site:wzor.example" }), brand: part(results(other), { asked: "Wzór" }), brandService: part(results(other), { rawId: "raw-2", asked: "Wzór Serwis" }), phrases: phrases(times(8, results(offers()))), ...more });
  const missing = (m: Outside) => index(m).google_missing;
  const empty = part(results([], { total: null }), { isEmpty: true });

  it("says so for a website nobody shows, with what was searched", () => {
    expect(missing(unknown())).toMatchObject({ state: "wrong", details: { tried: ["site:wzor.example", "Wzór", "Wzór Serwis"] } });
    expect(missing(unknown()).details).not.toHaveProperty("misread");
    expect(first(unknown())).toEqual({ verdict: "gap", first: "google_missing" });
  });
  it.each<[string, Partial<Outside>]>([
    ["every answer came empty", { brand: empty, brandService: { ...empty, rawId: "raw-2" } }],
    ["an answer had no ordinary results", { brand: part(results(null)) }],
    ["an answer broke off", { brand: part(results(offers()), { isPartial: true }) }],
    ["an answer ends far short of what Google holds", { brandService: part(results(other, { total: 900 }), { rawId: "raw-2" }) }],
    ["the address search broke off", { site: part(results([]), { isPartial: true }) }],
    ["a page of a subdomain is shown", { phrases: phrases([results([hit(14, "https://sklep.wzor.example/")])]) }],
  ])("is not known, and was misread, when %s", (_, more) => {
    expect(missing(unknown(more))).toMatchObject({ state: _ === "a page of a subdomain is shown" ? "good" : "unknown" });
    if (missing(unknown(more)).state === "unknown") expect(missing(unknown(more)).details).toHaveProperty("misread");
  });
  it.each([["www", "https://www.wzor.example/"], ["a language folder", "https://wzor.example/en/oferta"], ["a tracking parameter", "https://wzor.example/?utm_source=x"]])("is there when a result is under %s", (_, url) => {
    expect(missing(unknown({ brand: part(results([hit(9, url)])) })).state).toBe("good");
  });
  it("is not known when the website shows outside the typed path, or another firm has the name and the address is empty", () => {
    const under = unknown({ brand: part(results([hit(1, "https://wzor.example/inny-dzial")])) });
    expect(missing({ ...under, us: { ...under.us, own: [{ host: "wzor.example", basePath: "/pl" }] } })).toMatchObject({ state: "unknown", details: { misread: 1 } });
    expect(missing(unknown({ strangers: new Set(["wzor-meble.example"]) })).state).toBe("unknown");
  });
  it("needs two different questions: one answer asked twice denies nothing, and is no misreading", () => {
    const once = missing(unknown({ brandService: part(results(other)) }));
    expect(once.state).toBe("unknown");
    expect(once.details).not.toHaveProperty("misread");
  });
  it("a phrase without the name never denies, and a short one that does not show us was not read", () => {
    expect(missing(unknown({ brand: null })).state).toBe("unknown");
    const [short, shows] = placesOn(good({ phrases: phrases([results([hit(1, "https://inny.example/")], { total: 500 }), results([hit(2, "https://wzor.example/")], { total: 500 })]) }));
    expect([short.got, shows.rank]).toEqual([null, 2]);
    expect(candidateChecks(good({ phrases: phrases([results([hit(1, "https://inny.example/")], { total: 500 })]) })).find(({ code }) => code === "phrases_low")!.details).toHaveProperty("misread");
  });
  it("another firm with the name, a listing and a database are denied only by what was read", () => {
    const short = { brand: part(results([hit(1, "https://inny.example/")], { total: 500 })) };
    expect(candidate(good(short)).name_collision.state).toBe("unknown");
    // No map and no panel anywhere may be a block that was not read.
    expect(candidate(good({ own: listings(), named: listings(), brand: part(results([hit(1, "https://wzor.example/", "Wzór")])) })).listing_missing.state).toBe("maybe");
    expect(nowhereOf(good(), candidateChecks(good())).find((one) => one.code === "labs_visibility")).toMatchObject({ holds: true });
    const bare = good({ ranked: part({ phrases: [] }, { isEmpty: true }) });
    expect(nowhereOf(bare, candidateChecks(bare)).find((one) => one.code === "labs_visibility")).toMatchObject({ holds: null });
  });
});

describe("[U.2] what else is stored about the website", () => {
  const at = new Date("2026-12-10T10:00:00Z"), seen = (...all: NonNullable<Outside["seen"]>["all"]) => ({ host: "wzor.example", from: at, until: at, all });
  it("indexing is not denied next to impressions in Search Console, and the listing of the run stays", () => {
    const m = good({ site: part(results([]), { asked: "site:wzor.example" }), brand: part(results([hit(1, "https://inny.example/")])), brandService: part(results([hit(1, "https://inny.example/")]), { rawId: "raw-2" }), phrases: phrases(times(8, results(offers()))) });
    const shown = { ...m, seen: seen({ store: "search_console", at, url: "https://wzor.example/o-nas" }) };
    expect(index(m).google_missing.state).toBe("wrong");
    expect(index(shown).google_missing).toMatchObject({ state: "unknown", details: { contradicted: [`search_console|${at.toISOString()}|https://wzor.example/o-nas`] } }); expect(first(shown).first).not.toBe("google_missing");
  });
  it("a phrase counts as taken when the daily reading of those days shows the website", () => {
    const low = good({ phrases: phrases([...times(3, own(2)), ...times(5, results(offers()))]) });
    expect(candidate(low).phrases_low.state).toBe("wrong");
    const daily = candidate(low).phrases_low.details.phrases as string[];
    const shown = candidate({ ...low, seen: seen({ store: "positions", at, phrase: daily[0], rank: 2, url: "https://wzor.example/" }) }).phrases_low;
    expect(shown).toMatchObject({ state: "good", details: { contradicted: [`positions|${at.toISOString()}|${daily[0]} — https://wzor.example/`] } });
    expect(shown.details.phrases).not.toContain(daily[0]);
  });
});

describe("[W4.G] the verdict of stage 2 by the kind of firm", () => {
  const nowhere = { phrases: phrases(times(8, results(offers()))), ranked: part({ phrases: [] }), brand: part(results([hit(1, "https://inny.example/")], { maps: [{ title: "Inna firma", host: "inny.example", cid: "1" }] })), brandService: part(results([])), own: listings(), named: listings() };
  const seen = { ...nowhere, own: listings(listing()), named: listings(listing()) };
  const linked = [site({ profiles: ["https://linkedin.com/in/wzor"] })];
  const profile = part(results([hit(1, "https://wzor.example/", "Wzór"), hit(2, "https://linkedin.com/in/wzor", "Wzór")]));
  it.each<[BusinessType, string, Partial<Outside>, string | null, string | null]>([
    ["local_service", "found and reviewed", {}, "works", null],
    ["local_service", "found in the map only", { phrases: phrases(times(8, results(offers(), { maps: [{ title: "Wzór", host: "wzor.example", cid: null }] }))) }, "works", null],
    ["local_service", "nowhere and without a listing", nowhere, "gap", "listing_missing"],
    ["local_service", "nowhere but with a listing", seen, "partial", "phrases_low"],
    ["local_service", "without a listing", { own: listings(), named: listings() }, "partial", "listing_missing"],
    ["local_service", "listings were not read", { own: null, named: null }, null, null],
    ["local_service", "fewer reviews", { own: listings(listing({ reviews: 5 })), named: listings() }, "partial", "reviews_below_median"],
    ["local_service", "nobody knows the median", { category: around([10, 20]) }, null, null],
    ["local_service", "places 6 to 10", { phrases: phrases(times(8, own(8))) }, "partial", "phrases_low"],
    ["national_service", "found", { own: null, named: null }, "works", null],
    ["national_service", "nowhere", nowhere, "gap", "phrases_low"],
    ["national_service", "nowhere in the results but known to the database", { ...nowhere, ranked: part({ phrases: [{ phrase: "a", volume: 1, rank: 4, url: null }] }) }, "partial", "phrases_low"],
    ["national_service", "places 11 to 20 only", { ...nowhere, phrases: phrases(times(8, results([...offers(), hit(14, "https://wzor.example/")]))) }, "partial", "phrases_low"],
    ["national_service", "one phrase was not read", { ...nowhere, phrases: phrases([...times(8, results(offers())), null]) }, "partial", "phrases_low"],
    ["ecommerce", "half of the chosen", { phrases: phrases([...times(5, own(2)), ...times(5, results(offers()))]) }, "works", null],
    ["ecommerce", "the unread ones could make the half", { phrases: phrases([...times(4, own(2)), ...times(4, results(offers())), null, null]) }, null, null],
    ["ecommerce", "the unread ones could not make the half", { phrases: phrases([...times(3, own(2)), ...times(6, results(offers())), null]) }, "partial", "phrases_low"],
    ["local_service", "the maps were not read", { phrases: phrases([...times(3, own(2)), ...times(5, results(offers(), { maps: null }))]) }, null, null],
    ["personal_brand", "found, with a profile it names", { brand: profile, pages: linked }, "works", null],
    ["personal_brand", "a profile the website does not name", { brand: profile, pages: [site({ outside: ["https://linkedin.com/in/wzor"] })] }, "partial", "profiles_unlisted"],
    ["personal_brand", "no profile was found", {}, null, null],
    ["personal_brand", "nowhere, not even by name", nowhere, "gap", "phrases_low"],
    ["personal_brand", "nowhere but by name", { ...nowhere, brand: part(results([hit(2, "https://wzor.example/")])) }, "partial", "phrases_low"],
  ])("%s: %s", (businessType, _, more, verdict, code) => {
    expect(second(good({ businessType, ...more }))).toEqual({ verdict, first: code });
  });
  it("without a kind of firm, or with fewer than eight phrases read, there is no verdict", () => {
    expect(second(good({ businessType: null }))).toEqual({ verdict: null, first: null });
    expect(second(good({ phrases: phrases(times(7, own(1))) }))).toEqual({ verdict: null, first: null });
    expect(second(good({ phrases: null }))).toEqual({ verdict: null, first: null });
    expect(candidate(good({ phrases: phrases([...times(7, results(offers())), null]) })).phrases_low).toMatchObject({ state: "unknown", details: { chosen: 8, read: 7 } });
  });
  it("[W4d] links change no verdict on either kind of account", () => {
    const [off, on] = [good({ clean: refused("module_inactive"), summary: refused("module_inactive"), places: refused("module_inactive") }), good({ clean: part({ domains: 0, isWhole: true, first: [] }) })];
    expect(candidate(off).links.state).toBe("access");
    expect(candidate(on).links).toMatchObject({ state: "note", details: { domains: 0 } });
    expect(second(off)).toEqual(second(on));
    expect(candidate(good({ clean: part({ domains: 900, isWhole: false, first: [] }) })).links.details).toEqual({ domainsAtLeast: 900 });
    // Refused for another reason, or not asked at all, is not "inactive".
    expect(candidate(good()).links.state).toBe("unknown");
  });
});

describe("[W4b] [F2.2] places and kinds of pages", () => {
  it("a place is a range, and beyond the twentieth nobody looked", () => {
    expect([1, 3, 4, 10, 11, 20, 21, null].map(rangeOf)).toEqual(["1-3", "1-3", "4-10", "4-10", "11-20", "11-20", "beyond", "beyond"]);
  });
  it("a site under a path of its language keeps its places on the map; under another path nobody can tell", () => {
    const onMap = results(offers(), { maps: [{ title: "Wzór", host: "wzor.example", cid: null }] });
    const under = (basePath: string) => {
      const m = good({ businessType: "national_service", phrases: phrases(times(8, onMap)) });
      return { ...m, us: { ...m.us, own: [{ host: "wzor.example", basePath }] } };
    };
    expect(second(under("/pl"))).toEqual({ verdict: "works", first: null });
    expect(placesOn(under("/serwis")).every((one) => one.onMap === null)).toBe(true);
    expect(second(under("/serwis")).verdict).toBeNull();
  });
  it("a block that was not read is not said to be empty", () => {
    const [unread, unknownMap] = placesOn(good({ phrases: phrases([results(null), results(offers(), { maps: null })]) }));
    expect([unread, unknownMap]).toMatchObject([{ got: null, rank: null }, { onMap: null, rank: null, isHit: false }]);
  });
  const lists = results([...Array.from({ length: 4 }, (_, i) => hit(i + 1, `https://lista${i}.example/ranking-serwisow`)), ...Array.from({ length: 4 }, (_, i) => hit(i + 5, `https://katalog${i}.example/`)), hit(9, "https://firma.example/oferta"), hit(10, "https://firma2.example/oferta")]);
  const types = new Map<string, HostType>(Array.from({ length: 4 }, (_, i) => [`katalog${i}.example`, { type: "directory", typedBy: "model" }]));
  it("rankings and directories count as one kind, which an offer page does not answer", () => {
    const m = good({ phrases: phrases(times(8, lists)), types });
    expect(mainKind(m, lists)).toEqual({ kind: "list", known: 10 });
    expect(candidate(m).page_type_mismatch).toMatchObject({ state: "wrong", details: { judged: 8, kinds: ["list"] } });
    expect(candidate(good({ phrases: phrases(times(8, lists)), types, cited: cited({ kinds: { offer: 2, post: 1 } }) })).page_type_mismatch.state).toBe("good"); // With a post there is a page that could stand there, and a page nobody could name may be one.
    expect(candidate(good({ phrases: phrases(times(8, lists)), types, cited: cited({ kinds: { other: 1 } }) })).page_type_mismatch.state).toBe("maybe");
    expect(candidate(good({ phrases: phrases(times(8, lists)), types, cited: cited({ partly: true }) })).page_type_mismatch.state).toBe("maybe");
  });
  it("a phrase where the firm already stands is not judged, and four are needed", () => {
    const there = results([hit(1, "https://wzor.example/"), ...lists.organic!.slice(1)]);
    expect(candidate(good({ phrases: phrases([...times(5, there), ...times(3, lists)]), types })).page_type_mismatch).toMatchObject({ state: "unknown", details: { judged: 3 } });
    const daily = { host: "wzor.example", from: new Date(), until: null, all: [{ store: "positions" as const, at: new Date(), phrase: "fraza 1", rank: 3, url: "https://wzor.example/" }] }; // [U.2] One that a daily reading of those days shows in the first ten is not judged, and the check says why.
    expect(candidate(good({ phrases: phrases([...times(4, lists), ...times(4, there)]), types, seen: daily })).page_type_mismatch).toMatchObject({ state: "unknown", details: { judged: 3, misread: 1, contradicted: [expect.stringContaining("fraza 1")] } });
  });
});

describe("[W4e] [F8.6] [F8.7] the listing", () => {
  const without = { own: listings(), named: listings() };
  it("is missing only when the live results show none either", () => {
    expect(candidate(good(without)).listing_missing).toMatchObject({ state: "wrong", strength: "strong" });
    expect(candidate(good({ ...without, businessType: "ecommerce" })).listing_missing.strength).toBe("medium");
    const live = good({ ...without, brand: part(results([], { panel: [{ title: "Wzór", host: "wzor.example", cid: "9" }] })) });
    expect(candidate(live).listing_missing).toMatchObject({ state: "note", details: { onMapOnly: 1 } });
    expect(second(live).verdict).toBeNull();
    expect(candidate(good({ ...without, brand: part(results([], { maps: null })) })).listing_missing.state).toBe("maybe");
    expect(candidate(good({ ...without, brand: null })).listing_missing.state).toBe("maybe");
    expect(candidate(good({ own: listings(), named: null })).listing_missing.state).toBe("unknown");
  });
  it("[F2.5] one that only has our name is not ours, and may be", () => {
    const alike = listing({ host: null, phone: null, street: "Krótka 1" });
    expect(candidate(good({ own: listings(), named: listings(alike) })).listing_missing).toMatchObject({ state: "maybe", details: { alike: ["Wzór, Krótka 1, Kraków"] } });
    // A profile in place of a website may be anybody's, a map may write the name longer, and a cut list may end before ours.
    expect(candidate(good({ own: listings(), named: listings(listing({ host: "facebook.com", phone: "999 888 777", street: "Krótka 1" })) })).listing_missing.state).toBe("maybe");
    expect(candidate(good({ ...without, brand: part(results([], { maps: [{ title: "Wzór Serwis", host: null, cid: "7" }] })) })).listing_missing.state).toBe("maybe");
    expect(candidate(good({ own: listings(), named: part({ listings: [], isWhole: false }) })).listing_missing.state).toBe("maybe");
    // "Warsaw" and "Warszawa": another spelling is no other city, until a listing shows how ours is spelled.
    const elsewhere = { own: listings(), named: listings(listing({ host: null, phone: null, street: "Krótka 1", city: "Gdańsk" })) };
    expect(candidate(good(elsewhere)).listing_missing.state).toBe("maybe");
    expect(candidate(good({ ...elsewhere, firms: [{ id: "f", name: "Rywal", host: null, listing: part({ listing: listing({ city: "Krakow" }) }), ads: null, links: null, hasPicture: false }] })).listing_missing.state).toBe("wrong");
    // One with its own website is another firm.
    expect(candidate(good({ own: listings(), named: listings(listing({ host: "inny.example", phone: null, street: "Krótka 1" })), types: new Map([["inny.example", { type: "competitor", typedBy: "model" }]]) })).listing_missing.state).toBe("wrong");
    expect(candidate(good({ own: listings(), named: listings(listing({ host: "inny.example", phone: null, street: "Krótka 1" })), strangers: new Set(["inny.example"]) })).listing_missing.state).toBe("wrong");
    // Of a website that nobody has named the kind of, nobody knows whose it is.
    expect(candidate(good({ own: listings(), named: listings(listing({ host: "umow-wizyte.example", phone: null, street: "Krótka 1" })) })).listing_missing.state).toBe("maybe");
    // At our address it may lead to the website the firm had before.
    expect(candidate(good({ own: listings(), named: listings(listing({ host: "dawny-wzor.example", phone: "999 888 777" })), types: new Map([["dawny-wzor.example", { type: "competitor", typedBy: "model" }]]) })).listing_missing.state).toBe("maybe");
  });
  it("two at one address are doubled, two at two addresses are branches", () => {
    const two = (more: Partial<Listing>) => candidate(good({ own: listings(listing(), listing({ id: "2", ...more })) })).listing_twice.state;
    expect(two({ street: "ul. Długa 5" })).toBe("wrong");
    expect(two({ street: "Krótka 1" })).toBe("note");
    expect(two({ street: null })).toBe("maybe");
    // The same one, found by the address and by the name.
    expect(candidate(good()).listing_twice.state).toBe("good");
  });
  it("a neighbour in the same building is another firm", () => {
    const neighbour = listing({ id: "2", title: "Wzór Meble", host: "meble.example", phone: "999 888 777" });
    expect(candidate(good({ own: listings(listing()), named: listings(listing(), neighbour) })).listing_twice.state).toBe("good");
  });
  it("names the fields it lacks", () => {
    expect(candidate(good({ own: listings(listing({ hasHours: false, category: null })), named: listings() })).listing_fields).toMatchObject({ state: "wrong", details: { missing: ["category", "hours"] } });
  });
  it("the median needs five others, all of them read, and a count of ours", () => {
    const of = (category: Outside["category"], reviews: number | null = 60) => ({ m: good({ category, own: listings(listing({ reviews })), named: listings() }) }).m;
    expect(reviewsOf(of(around([10, 20, 30, 40]))).median).toBeNull();
    expect(reviewsOf(of(around([10, 20, 30, 40, 50]))).median).toBe(30);
    expect(reviewsOf(of(around([10, 20, 30, 40, 50, 60]))).median).toBe(35);
    expect(reviewsOf(of(around([10, 20, 30, 40, 50], { isWhole: false }))).median).toBeNull();
    expect(candidate(of(around([10, 20, 30, 40, 50], { others: 7 }))).reviews_below_median).toMatchObject({ state: "good", details: { reviews: 60, median: 30, counted: 5, withoutCount: 2 } });
    expect(candidate(of(around([10, 20, 30, 40, 50]), null)).reviews_below_median.state).toBe("unknown");
    expect(candidate(of(around([70, 80, 90, 100, 110]))).reviews_below_median.state).toBe("wrong");
    expect(candidate(of(refused("category_unknown"))).reviews_below_median.state).toBe("unknown");
  });
  it("another number is a flaw, another way to write it a remark", () => {
    const with_ = (more: Partial<Listing>, pages = [site()]) => candidate(good({ own: listings(listing(more)), named: listings(), pages }));
    expect(with_({ phone: "+48 999 888 777" }).contact_differs).toMatchObject({ state: "wrong", details: { fields: ["phone"], inListing: ["+48 999 888 777"], inRegister: ["123456789"] } });
    expect(with_({}).contact_differs.state).toBe("good");
    expect(with_({}).contact_spelling).toMatchObject({ state: "wrong", strength: "cheap" });
    expect(with_({}, [site({ entities: [{ name: "Wzór", phone: "222 333 444", address: null }] })]).contact_differs).toMatchObject({ state: "wrong", details: { inData: ["222 333 444"] } });
    // The data of a customer or of an author are not ours.
    expect(with_({}, [site({ entities: [{ name: "Klient", phone: "222 333 444", address: null }] })]).contact_differs.state).toBe("good");
    expect(with_({ title: "Zupełnie inna nazwa" }).contact_differs).toMatchObject({ state: "wrong", details: { fields: ["name"] } });
  });
});

describe("[F2.5] [F8.9] the bare name and the profiles", () => {
  const byName = (...more: Result[]) => part(results([hit(1, "https://wzor.example/", "Wzór"), ...more]));
  it("another firm with the name is a guess until a person says so", () => {
    const m = good({ brand: byName(hit(2, "https://wzor-meble.example/", "Wzór: meble na wymiar")) });
    expect(candidate(m).name_collision).toMatchObject({ state: "maybe", details: { hosts: ["wzor-meble.example"] } });
    expect(candidate({ ...m, strangers: new Set(["wzor-meble.example"]) }).name_collision.state).toBe("wrong");
    expect(candidate({ ...m, mentions: part({ count: 14, hosts: [], tone: { positive: 1, negative: 0, neutral: 2 } }) }).mentions.details).toMatchObject({ mentions: 14, mixed: 1 });
    expect(candidate(good({ brand: byName(hit(2, "https://katalog.example/wzor", "Wzór w katalogu")), types: new Map([["katalog.example", { type: "directory", typedBy: "model" }]]) })).name_collision.state).toBe("good");
    expect(candidate(good({ brand: null })).name_collision.state).toBe("unknown");
  });
  it("a profile is ours when our website leads there or it names our address, and otherwise somebody has to say", () => {
    const profile = hit(2, "https://www.linkedin.com/company/wzor", "Wzór");
    const pages = (more: object) => [site(more)];
    expect(candidate(good({ brand: byName(profile) })).profiles_unlisted).toMatchObject({ state: "maybe", details: { unsure: [profile.url] } });
    expect(candidate(good({ brand: byName(profile), pages: pages({ outside: ["https://linkedin.com/company/wzor/"] }) })).profiles_unlisted).toMatchObject({ state: "wrong", details: { unlisted: [profile.url] } });
    expect(candidate(good({ brand: byName({ ...profile, text: "Serwis, wzor.example" }) })).profiles_unlisted.state).toBe("wrong");
    expect(candidate(good({ brand: byName(profile), pages: pages({ profiles: ["https://linkedin.com/company/wzor"] }) })).profiles_unlisted.state).toBe("good");
    // None found is not "none missing", and data that were not read are not "no data".
    expect(candidate(good()).profiles_unlisted.state).toBe("unknown");
    expect(candidate(good({ brand: byName(profile), pages: pages({ profiles: undefined }) })).profiles_unlisted.state).toBe("unknown");
  });
});

it("[W4a] an empty database is said beside what the live results show, and is no zero", () => {
  expect(candidate(good({ rank: part({}, { isEmpty: true }) })).labs_visibility).toMatchObject({ state: "note", details: { known: 0, ten: 8 } });
  // Nothing was read live either, so there is nothing to say beside it.
  expect(candidate(good({ rank: part({}, { isEmpty: true }), phrases: phrases(times(8, null)) })).labs_visibility.details).toEqual({ known: 0 });
  expect(candidate(good({ rank: refused("not_supported") })).labs_visibility.state).toBe("unknown");
  expect(candidate(good({ mentions: part({} as never, { isEmpty: true }) })).mentions).toMatchObject({ state: "note", details: { known: 0 } });
  expect(candidate(good({ clean: part({ domains: 0, isWhole: true, first: [] }, { isEmpty: true }) })).links.details).toEqual({ known: 0 });
});

it("every check of both stages always answers, and each code, detail, tool and way to settle it has a text", () => {
  const rich = good({ own: listings(listing({ hasHours: false, phone: "+48 999 888 777" }), listing({ id: "2" })), brand: part(results([hit(1, "https://inny.example/", "Wzór"), hit(2, "https://linkedin.com/in/x", "Wzór")])), rank: part({ rank: { first3: 1, first10: 2, to20: 3, phrases: 9, visits: 1 } }), clean: part({ domains: 5, isWhole: false, first: [] }), mentions: part({ count: 3, hosts: [{ host: "a.example", count: 1 }], tone: { positive: 1, negative: 1, neutral: 1 } }), phrases: phrases(times(8, results(offers()))), titles: part({ said: [said("old")], named: 1 }) });
  for (const m of [good(), rich, good({ phrases: null, brand: null, site: null, titles: null, cited: null, own: null, named: null })]) {
    expect(indexChecks(m).map(({ code }) => code).sort()).toEqual([...INDEX_CODES].sort());
    expect(candidateChecks(m).map(({ code }) => code).sort()).toEqual([...CANDIDATE_CODES].sort());
    for (const { code, details } of [...indexChecks(m), ...candidateChecks(m)]) {
      expect(en.audit.checks).toHaveProperty(code);
      for (const key of Object.keys(details)) expect(en.audit.details, `${code} ${key}`).toHaveProperty(key);
    }
  }
  for (const by of Object.values(OUTSIDE_SETTLED_BY)) expect(en.audit.settledBy).toHaveProperty(by);
});

it("[W8a] counts the phrases in the first ten and those that may still be there", () => {
  const all = phrases([own(3), own(8), results(offers()), results(offers(), { maps: null }), null]);
  expect(phraseCounts(placesOn(good({ phrases: all })))).toEqual({ chosen: 5, read: 4, ten: 2, hit: 1, mayHit: 2, mayTen: 2 });
});
it("[W8a] says of each place whether the firm is missing there, or that nobody read it", () => {
  const holds = (more: Partial<Outside>) => { const m = good(more); return Object.fromEntries(nowhereOf(m, candidateChecks(m)).map((one) => [one.code, one.holds])); };
  expect(holds({})).toEqual({ phrases_low: false, labs_visibility: true, listing_missing: false });
  const nowhere = { phrases: phrases(times(8, results(offers()))), brand: part(results([hit(1, "https://inny.example/")], { maps: [{ title: "Inna firma", host: "inny.example", cid: "1" }] })), own: listings(), named: listings() };
  // An empty answer to the name says nothing about a listing.
  expect(holds({ ...nowhere, brand: part(results([])) })).toEqual({ phrases_low: true, labs_visibility: true, listing_missing: null });
  expect(holds(nowhere)).toEqual({ phrases_low: true, labs_visibility: true, listing_missing: true });
  expect(holds({ ...nowhere, ranked: null, own: null, phrases: phrases([...times(8, results(offers())), null]) })).toEqual({ phrases_low: null, labs_visibility: null, listing_missing: null });
  expect(holds({ ...nowhere, businessType: "personal_brand", brand: null })).toEqual({ phrases_low: true, labs_visibility: true, name_collision: null });
});
it("judges a run with the kind of firm it is given, and leaves out the stages it stored nothing for", () => {
  const judged = judgedOf({ material: null, outside: good({ category: null }), content: null }, "local_service");
  expect(judged).toMatchObject({ businessType: "local_service", index: { verdict: "needs_access" }, candidate: { verdict: null, phrases: { chosen: 8, hit: 8 } }, access: null, understanding: null, citation: null });
  expect(judgedOf({ material: null, outside: good({ category: null }), content: null }, "national_service").candidate!.verdict).toBe("works");
});
