import { describe, expect, it } from "vitest";
import { type About, comparedParts, inPress, isAbout, newPlaces, onWebsite, type PaidDay, promoted, reviewsGrown } from "./changes";
import type { Article, Firm, Page, Reading } from "./types";

const firm = (more: Partial<Firm> = {}): Firm => ({ id: "a", name: "Kawowy Serwis", host: "rywal.example", alsoHosts: [], listingId: "1", since: new Date("2026-08-01"), ...more });
const page = (path: string, more: Partial<Page> = {}): Page => ({ url: `https://rywal.example${path}`, title: `Strona ${path}`, headings: [], amounts: [], terms: [], types: [], ...more });
const NOTHING: Reading = { site: "read", addresses: null, pages: [], listing: null, ads: null, clean: null, fresh: null, posts: null, news: null, seen: null, problems: {} };
const reading = (more: Partial<Reading> = {}): Reading => ({ ...NOTHING, ...more });
const listed = (paths: string[], isWhole = true) => ({ list: paths.map((path) => `https://rywal.example${path}`), isWhole });
const at = new Date("2026-11-02T06:00:00Z");
const DAYS = { from: "2026-10-03", to: "2026-11-02" };
const short = (found: { kind: string; before: unknown; after: unknown }[]) => found.map(({ kind, before, after }) => [kind, before, after]);
const paths = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `/p${from + i}`);

describe("[J.3] what changed on the website of a firm", () => {
  it("names new and gone addresses, however they are written, those that were read first", () => {
    const found = onWebsite("a", reading({ addresses: listed(["/", "/oferta", "/stara"]) }), reading({ addresses: listed(["/", "/oferta/", "/nowa", "/blog/odkamienianie"]), pages: [page("/blog/odkamienianie", { title: "Odkamienianie ekspresu" })] }));
    expect(found.map(({ kind, url, after }) => [kind, url, after])).toEqual([
      ["new_page", "https://rywal.example/blog/odkamienianie", "Odkamienianie ekspresu"], ["new_page", "https://rywal.example/nowa", null], ["gone_page", "https://rywal.example/stara", null],
    ]);
  });
  it("says nothing of addresses when either list is cut or was not read", () => {
    const [few, many] = [listed(["/"]), listed(["/", "/a"])];
    for (const [then, now] of [[listed(["/"], false), many], [few, listed(["/", "/a"], false)], [null, many], [few, null]] as const) expect(onWebsite("a", reading({ addresses: then }), reading({ addresses: now }))).toEqual([]);
  });
  it("what was read says more than the sitemap: a page that is still there is not gone, and one that was read before is not new", () => {
    const then = reading({ addresses: listed(["/", "/cennik"]), pages: [page("/porady/x")] });
    expect(onWebsite("a", then, reading({ addresses: listed(["/", "/porady/x"]), pages: [page("/cennik"), page("/porady/x")] }))).toEqual([]);
  });
  it("says of what it could compare, so that silence is not taken for no change", () => {
    expect(comparedParts(reading(), reading())).toEqual([]);
    expect(comparedParts(reading({ addresses: listed(["/"]) }), reading({ addresses: listed(["/"], false) }))).toEqual([]);
    expect(comparedParts(reading({ pages: [page("/")] }), reading({ pages: [page("/")], posts: { list: [], at } }))).toEqual(["site", "posts"]);
    expect(comparedParts(reading({ listing: { id: "1", reviews: 4, rating: 5, at } }), reading({ listing: { id: "2", reviews: 4, rating: 5, at } }))).toEqual([]);
  });
  it("a website of 12 pages that was built again gives one line, and none about its pages", () => {
    const then = reading({ addresses: listed(["/", ...paths(0, 11)]), pages: [page("/", { title: "Przed" })] });
    expect(short(onWebsite("a", then, reading({ addresses: listed(["/", ...paths(20, 31)]), pages: [page("/", { title: "Po" })] })))).toEqual([["rebuilt", 12, 12]]);
    // Many new ones and none gone is only a busy month.
    expect(onWebsite("a", reading({ addresses: listed(["/"]) }), reading({ addresses: listed(["/", ...paths(0, 6)]) })).map(({ kind }) => kind)).toEqual(Array(6).fill("new_page"));
  });
  it("compares title, questions, prices, terms and structured data of a page that both readings have", () => {
    const then = reading({ pages: [page("/oferta", { title: "Oferta", headings: ["Oferta", "Ile to trwa?"], types: ["Service"] }), page("/tylko-wtedy", { amounts: ["1 pln"] })] });
    const now = reading({ pages: [page("/oferta/", { title: "Oferta i ceny", headings: ["Nowa oferta", "Ile to trwa?", "Czy jest gwarancja?"], amounts: ["200 pln"], terms: ["3 dni"], types: ["Service", "FAQPage"] })] });
    expect(short(onWebsite("a", then, now))).toEqual([["title", "Oferta", "Oferta i ceny"], ["headings", null, "Czy jest gwarancja?"], ["price", null, "200 pln"], ["term", null, "3 dni"], ["structured", null, "FAQPage"]]);
    // The same words in other letters are the same title.
    expect(onWebsite("a", reading({ pages: [page("/", { title: "Serwis – Kraków" })] }), reading({ pages: [page("/", { title: "serwis - kraków" })] }))).toEqual([]);
  });
});

describe("[J.4] what a firm does to be found", () => {
  it("ads are new only after a whole reading that had none; a cut list says at least", () => {
    const ads = (count: number, isWhole = true, first: string | null = null) => reading({ ads: { count, isWhole, first, at } });
    expect(promoted(firm(), ads(0), ads(3, true, "2026-10-12"), [], DAYS)).toMatchObject([{ kind: "ads_new", before: 0, after: 3, at: "2026-10-12" }]);
    expect(promoted(firm(), ads(0), ads(40, false), [], DAYS)).toMatchObject([{ after: "≥ 40", at: null }]);
    for (const [then, now] of [[ads(2), ads(5)], [reading(), ads(5)], [ads(0), reading()], [ads(5), ads(0)]] as const) expect(promoted(firm(), then, now, [], DAYS)).toEqual([]);
  });
  it("ads on our phrases are told from the month before, also those of its second website", () => {
    const on = (followedId: string, day: string, paid: string[]): PaidDay => ({ followedId, day, top: { organic: {}, paid } });
    const told = (days: PaidDay[]) => promoted(firm({ alsoHosts: ["drugi.example"] }), reading(), reading(), days, DAYS);
    expect(told([on("1", "2026-10-01", ["rywal.example"]), on("1", "2026-10-29", []), on("2", "2026-10-01", []), on("2", "2026-10-29", ["sklep.drugi.example"])])).toMatchObject([{ kind: "ads_on_phrases", before: 1, after: 1, of: 2 }]);
    // A phrase that is followed since then was never known to be free of ads.
    expect(told([on("1", "2026-10-01", []), on("1", "2026-10-29", []), on("new", "2026-10-29", ["rywal.example"])])).toEqual([]);
    // The day of the last reading belongs to what was known then.
    expect(told([on("1", "2026-10-03", ["rywal.example"]), on("1", "2026-10-29", ["rywal.example"])])).toEqual([]);
    expect(told([{ followedId: "1", day: "2026-10-01", top: { unread: true } }, on("1", "2026-10-29", ["rywal.example"])])).toEqual([]);
  });
  it("only posts since the last reading are new", () => {
    const list = [{ at: "2026-10-20T08:00:00Z", url: null, text: "Promocja" }, { at: "2026-09-20T08:00:00Z", url: null, text: "Stary" }, { at: null, url: null, text: "Bez daty" }];
    expect(promoted(firm(), reading(), reading({ posts: { list, at } }), [], DAYS)).toMatchObject([{ kind: "post", after: "Promocja", at: "2026-10-20T08:00:00Z" }]);
  });
  it("[J.8] new linking domains are those that a whole earlier list did not have; without one, those first seen in the last weeks", () => {
    const links = (hosts: string[], isWhole = true) => ({ count: hosts.length, isWhole, hosts, at });
    const fresh = { count: 9, isWhole: true, at };
    const told = (then: Partial<Reading>, now: Partial<Reading>) => short(promoted(firm(), reading(then), reading(now), [], DAYS));
    expect(told({ clean: links(["a.example"]) }, { clean: links(["a.example", "b.example"]), fresh })).toEqual([["domains", null, 1]]);
    expect(told({ clean: links(["a.example"]) }, { clean: links(["a.example"]), fresh })).toEqual([]);
    expect(told({ clean: links(["a.example"], false) }, { clean: links(["b.example"]), fresh })).toEqual([["domains", null, 9]]);
    expect(told({}, { fresh: { ...fresh, isWhole: false } })).toEqual([["domains", null, "≥ 9"]]);
  });
  it("reviews are compared on one listing alone", () => {
    const of = (id: string, reviews: number) => reading({ listing: { id, reviews, rating: 4.5, at } });
    expect(short(promoted(firm(), of("1", 40), of("1", 52), [], DAYS))).toEqual([["reviews", 40, 52]]);
    expect(promoted(firm(), of("1", 40), of("2", 90), [], DAYS)).toEqual([]);
  });
});

describe("[J.4] the press", () => {
  const about: About = { city: "Kraków", services: ["Naprawa ekspresu"], hosts: ["example.com", "rywal.example"], lookalikes: ["obcy.example"] };
  const article = (more: Partial<Article> = {}): Article => ({ at: "2026-10-20T08:00:00Z", url: "https://portal.example/1", host: "portal.example", title: "Kawowy Serwis otwiera drugi punkt", text: null, ...more });
  it("a name of one word needs the city, a service or the website beside it", () => {
    const one = firm({ name: "Filiżanka" });
    expect(isAbout(one, article({ title: "Pękła mi filiżanka" }), about)).toBe(false);
    for (const text of ["Filiżanka to zakład w Krakowie", "Filiżanka: naprawa ekspresów od ręki", "Filiżanka (rywal.example)"]) expect(isAbout(one, article({ title: "Lokalnie", text }), about), text).toBe(true);
    expect(isAbout(firm(), article(), about)).toBe(true);
    for (const more of [{ host: "blog.rywal.example" }, { host: "obcy.example" }, { title: "Inny temat" }]) expect(isAbout(firm(), article(more), about)).toBe(false);
  });
  it("a portal that wrote about two firms is one line, and nothing older than the last reading counts", () => {
    const other = firm({ id: "b", name: "Ekspres Plus", host: null });
    const from = new Date("2026-10-03T06:00:00Z");
    const both = article({ url: "https://portal.example/2", at: "2026-10-25T08:00:00Z", title: "Ekspres Plus i konkurenci" });
    expect(inPress([{ firm: firm(), from, news: [article(), article({ host: "gazeta.example", url: "https://gazeta.example/1" }), article({ at: "2026-09-30T08:00:00Z" })] }, { firm: other, from, news: [both] }], about)).toMatchObject({
      one: [{ kind: "article", firmIds: ["a"], url: "https://gazeta.example/1" }], many: [{ kind: "article", firmIds: ["a", "b"], url: "https://portal.example/2", after: "Ekspres Plus i konkurenci" }],
    });
    // A firm without an earlier reading has no news yet.
    expect(inPress([{ firm: firm(), from: null, news: [article()] }], about)).toEqual({ one: [], many: [] });
  });
});

it("[J.3] a place that links to several firms is new only against a whole earlier list", () => {
  const then = { list: [{ host: "stary.example", firms: 2 }], isWhole: true };
  const now = { list: [...then.list, { host: "nowy.example", firms: 2 }, { host: "trzeci.example", firms: 3 }] };
  expect(newPlaces(then, now, ["a", "b", "c"])).toMatchObject([{ url: "https://nowy.example/", after: 2, firmIds: [] }, { url: "https://trzeci.example/", after: 3, firmIds: ["a", "b", "c"] }]);
  expect(newPlaces({ ...then, isWhole: false }, now, ["a"])).toEqual([]);
  expect(newPlaces(null, now, ["a"])).toEqual([]);
});

it("[J.5] their reviews grow faster by the median of the firms whose listing is the same, and says how many", () => {
  const of = (reviews: number, id = "1") => ({ id, reviews });
  const their = (...grown: number[]) => grown.map((by, i) => ({ firmId: `${i}`, then: of(10), now: of(10 + by) }));
  const ours = { then: of(20), now: of(23) };
  expect(reviewsGrown(ours, [...their(2, 9, 4), { firmId: "x", then: of(1), now: of(500, "2") }])).toMatchObject({ reviews: "faster", of: 3, change: { before: 3, after: 4, firmIds: ["0", "1", "2"] } });
  expect(reviewsGrown(ours, their(2, 4))).toMatchObject({ reviews: "not", of: 2, change: null });
  expect(reviewsGrown({ then: of(20), now: of(15) }, their(0))).toMatchObject({ reviews: "not" });
  expect(reviewsGrown({ then: of(20), now: null }, their(9))).toMatchObject({ reviews: "unknown", change: null });
  expect(reviewsGrown(ours, [])).toMatchObject({ reviews: "unknown", of: 0 });
});
