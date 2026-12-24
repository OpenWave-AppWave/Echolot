import { describe, expect, it } from "vitest";
import { cardOf, type CheckedCard } from "./card";
import { citationChecks, citationVerdict, featuresOf, lowestCard, offerShows, understandingChecks, understandingVerdict } from "./checks";
import { heldNow } from "./held";
import { type CitedPage, type Content, type ContentPage, countedFrom } from "./material";
import { type About, readingOf } from "./page-reading";
import { READ_CRITERIA, READ_ELEMENTS } from "./prompt";
import type { CrawlFacts, Lighthouse } from "./reads";

const AT = new Date("2026-12-24T10:00:00Z");
const ABOUT: About = { language: "pl", services: ["Naprawa ekspresów"], city: "Kraków", phones: [], register: [{ id: "a", type: "price", subject: "Naprawa ekspresów", value: "200 zł", isKnown: true }, { id: "b", type: "time", subject: "Naprawa ekspresów", value: "2 dni", isKnown: true }] };
const DATA = '<script type="application/ld+json">{"@type":"LocalBusiness","@id":"https://example.com/#firma","name":"Serwis","areaServed":"Kraków","inLanguage":"pl","offers":{"@type":"Offer","name":"Naprawa ekspresów","price":"200","priceCurrency":"PLN"}}</script>';
const GOOD = '<main><h1>Naprawa ekspresów</h1><p>Naprawa ekspresów w Krakowie kosztuje 200&nbsp;zł.</p><h2>Ile trwa naprawa?</h2><p>2 dni od przyjęcia.</p><h2>Czy dojeżdżacie?</h2><p>Tak, w Krakowie.</p><p>Przed każdą naprawą podajemy pełny koszt i czekamy na zgodę klienta, a po niej dajemy gwarancję na wymienione części.</p><time datetime="2026-12-01">1 grudnia</time><a href="tel:+48600100200">Zadzwoń do nas</a><a href="/o-nas">O nas</a><a href="/kontakt">Kontakt</a></main>';
const everything = (points: 0 | 1 | 2 | null): CheckedCard => ({ goal: "Zamówienie", criteria: READ_CRITERIA.map((key) => ({ key, points, good: points ? "Dobre zdanie." : null, bad: points === 2 ? null : "Złe zdanie." })), elements: READ_ELEMENTS.map((key) => ({ key, state: "present" as const, quote: "Zdanie." })), rejected: 0 });
const light = (performance: number, accessibility = 98, failed: Lighthouse["failed"] = []): NonNullable<ContentPage["lighthouse"]> => ({ times: 1, versions: ["12"], performance, accessibility, spread: null, values: [{ version: "12", performance, accessibility, lcp: 1, tbt: 1, cls: 0, failed }], rawId: "light", at: AT });

const FILL = `<p>${"Zapraszamy wszystkich klientów do naszego warsztatu w centrum miasta. ".repeat(4)}</p>`;
function pageOf(body: string, { address = "/oferta", kind = "offer" as ContentPage["kind"], head = DATA, points = 2 as 0 | 1 | 2 | null, h1 = 1 } = {}): ContentPage {
  const reading = readingOf(`<!doctype html><html lang="pl"><head><title>Naprawa ekspresów w Krakowie</title>${head}</head><body>${body}</body></html>`, ABOUT, { description: "Naprawa ekspresów w Krakowie od 200 zł, w dwa dni robocze, z gwarancją.", h1 });
  const read = everything(points);
  return { id: address, address, url: `https://example.com${address}`, kind, status: 200, problem: null, reading, rawId: `raw ${address}`, card: { id: "c", goal: read.goal, read, problem: null, card: cardOf(read, countedFrom(reading, true), [], AT) }, lighthouse: light(80), tagManager: false };
}
const crawlOf = (more: Partial<CrawlFacts> = {}): CrawlFacts => ({ status: "no_errors", crawled: 5, most: 500, stopped: "empty_queue", read: 5, broken: [], brokenLinks: 0, orphans: [], orphanPages: 0, titles: [], repeatedTitles: 0, links: 9, linksPartly: false, ...more });
const site = (more: Partial<Content> = {}): Content => ({
  pages: [pageOf(GOOD, { address: "/", kind: "home" }), pageOf(GOOD), pageOf(GOOD, { address: "/o-nas", kind: "about" })],
  firms: [], files: { files: [], documents: [] }, answers: { valid: 4, read: 4, wrong: 0, ownCited: 1, searched: 3, onSite: [], disagreements: 0 }, topics: [], crawl: { facts: crawlOf(), rawId: "crawl", at: AT }, pictures: [], sitemap: { total: 5, partly: false }, ...more,
});
const rival = (host: string, body: string): CitedPage => ({ firmId: host, url: `https://${host}/`, answers: 2, problem: null, status: 200, rawId: host, reading: pageOf(body, { head: "" }).reading, card: null, lighthouse: null });
const stage4 = (content: Content) => {
  const checks = understandingChecks(content);
  return { of: (code: (typeof checks)[number]["code"]) => checks.find((one) => one.code === code)!, ...understandingVerdict(content, checks) };
};
const stage5 = (content: Content) => {
  const checks = citationChecks(content);
  return { of: (code: (typeof checks)[number]["code"]) => checks.find((one) => one.code === code)!, ...citationVerdict(content, checks) };
};
const withOffer = (page: ContentPage, more: Partial<Content> = {}) => site({ pages: [pageOf(GOOD, { address: "/", kind: "home" }), page, pageOf(GOOD, { address: "/o-nas", kind: "about" })], ...more });

describe("what the points of stages 4 and 5 are counted from", () => {
  it("[W8a] the weakest page that sells gives the card, and one without a card gives none", () => {
    const weak = pageOf(GOOD, { address: "/oferta-2", points: 0 });
    expect(lowestCard(site({ pages: [...site().pages, weak] }))).toEqual({ atLeast: weak.card!.card.atLeast, atMost: weak.card!.card.atMost });
    expect(lowestCard(withOffer({ ...pageOf(GOOD), card: null }))).toBeNull();
  });
  it("[W8a] a price and a process count with their words, and are missing only when every page was read", () => {
    expect(offerShows(site())).toMatchObject({ price: { holds: true, address: "/oferta", quote: expect.stringContaining("200") }, process: { holds: true, quote: "Zdanie." } });
    const page = pageOf(`<main><h1>Naprawa</h1></main>${FILL}`);
    page.card!.read!.elements = page.card!.read!.elements.map((one) => ({ ...one, state: "missing", quote: null }));
    expect(offerShows(withOffer(page))).toMatchObject({ price: { holds: false }, process: { holds: false } });
    expect(offerShows(withOffer({ ...page, reading: null, card: null }))).toMatchObject({ price: { holds: null }, process: { holds: null } });
  });
  it("[D.5] a price that differs says which service and page it is about", () => {
    const differs = stage4(withOffer(pageOf(GOOD.replace("200&nbsp;zł", "250&nbsp;zł")))).of("price_in_data").details;
    expect(differs).toMatchObject({ services: ["Naprawa ekspresów"], at: ["/oferta"] });
    expect((differs.prices as string[])[0].startsWith("/oferta: Naprawa ekspresów: ")).toBe(true);
  });
});

describe("stage 4", () => {
  it("works when the cards are full and the data agree", () => expect(stage4(site())).toMatchObject({ verdict: "works", first: null }));
  it("[W6.1] calls a card low only when unjudged criteria could not lift it", () => {
    // Low by the model alone is a question, and the stage is still not met.
    const byModel = stage4(withOffer(pageOf(GOOD, { points: 0 })));
    expect(byModel.of("card_low")).toMatchObject({ state: "maybe", routes: ["/oferta"] });
    expect([byModel.verdict, byModel.first]).toEqual(["partial", "card_low"]);
    expect(stage4(withOffer(pageOf("<main><h1>Naprawa</h1><p>Zapraszamy.</p></main>" + FILL, { points: 0 }))).of("card_low").state).toBe("wrong");
    const unjudged = stage4(withOffer(pageOf(GOOD, { points: null })));
    expect(unjudged.of("card_low").state).toBe("unknown");
    expect(unjudged.verdict).toBeNull();
  });
  it("[W6.2] what only the model misses is a question, what code misses is a finding", () => {
    const page = pageOf(GOOD);
    page.card!.read!.elements[0] = { key: "process", state: "missing", quote: null };
    expect(stage4(withOffer(page)).of("page_elements")).toMatchObject({ state: "maybe", details: { proposed: ["process"] } });
    expect(stage4(withOffer(pageOf("<main><h1>Naprawa</h1><p>Zapraszamy.</p></main>" + FILL))).of("page_elements")).toMatchObject({ state: "wrong", details: { elements: ["price", "faq", "contact"] } });
  });
  it("[R.6] a price in the data that differs from the page is one finding with both", () => {
    const { of, verdict, first } = stage4(withOffer(pageOf(GOOD.replace("200&nbsp;zł", "250&nbsp;zł"))));
    expect(of("price_in_data")).toMatchObject({ state: "wrong", strength: "strong", routes: ["/oferta"], rawId: "raw /oferta", details: { prices: [expect.stringMatching(/200.*\/ 250/)] } });
    expect([verdict, first]).toEqual(["partial", "price_in_data"]);
  });
  it("[F7.4] a file about one page is certain, one about the whole website is a question", () => {
    const file = (isOfPage: boolean) => site({ files: { documents: [], files: [{ address: "/llms.txt", rawId: "file", isOfPage, count: 1, missing: [{ amount: "300", currency: "PLN", sentence: "Naprawa 300 zł." }] }] } });
    expect(stage4(file(true)).of("price_in_file")).toMatchObject({ state: "wrong", rawId: "file" });
    expect(stage4(file(false)).of("price_in_file")).toMatchObject({ state: "maybe", rawId: null });
  });
  it("[X.3] says that nothing is wrong only when every answer was read", () => {
    const one = { type: "price", quote: "150 zł", value: "150 zł", subject: "Naprawa ekspresów", known: "200 zł", answers: 2, page: "/oferta", rawId: "raw", sentence: "Naprawa 150 zł." };
    const answers = (more: object) => stage4(site({ answers: { ...site().answers!, ...more } })).of("answer_from_page");
    expect(answers({ wrong: 1, onSite: [{ ...one, named: true }] })).toMatchObject({ state: "wrong", routes: ["/oferta"], details: { wrong: ["150 zł / 200 zł"] } });
    expect(answers({ wrong: 1, onSite: [{ ...one, named: false }] }).state).toBe("maybe");
    expect(answers({ wrong: 1 })).toMatchObject({ state: "note", details: { wrongInAnswers: 1, searched: 3 } });
    expect(answers({ read: 3 }).state).toBe("unknown");
    expect(answers({}).state).toBe("good");
  });
  it("does not say that the files hold nothing wrong while a page was not read", () => {
    const file = (partly: boolean) => stage4(site({ files: { documents: [], files: [], partly } })).of("price_in_file").state;
    expect([file(true), file(false)]).toEqual(["unknown", "note"]);
  });
  it("[W6.3] tells a website without data from one whose data a tag manager writes", () => {
    const bare = pageOf(GOOD, { head: "" });
    expect(stage4(withOffer(bare)).of("data_none").state).toBe("wrong");
    expect(stage4(withOffer({ ...bare, tagManager: true })).of("data_none").state).toBe("maybe");
    expect(stage4(withOffer(pageOf(GOOD, { head: '<script type="application/ld+json">{"@type":}</script>' }))).of("data_broken")).toMatchObject({ state: "wrong", routes: ["/oferta"], details: {} });
  });
  it("[W7.2] reads accessibility from Lighthouse, and a missing name counts for much", () => {
    const page = (accessibility: number, id: string) => stage4(withOffer({ ...pageOf(GOOD), lighthouse: light(80, accessibility, [{ id, title: id, count: 1, examples: [] }]) })).of("accessibility");
    expect(page(90, "heading-order")).toMatchObject({ state: "wrong", strength: "medium", rawId: "light" });
    expect(page(96, "label")).toMatchObject({ state: "wrong", strength: "strong" });
    expect(stage4(site({ pages: site().pages.map((one) => ({ ...one, lighthouse: null })) })).of("accessibility").state).toBe("unknown");
  });
  it("[Q.3] makes no verdict of a walk that did not see the whole website", () => {
    const walk = (more: Partial<CrawlFacts>, rest: Partial<Content> = {}) => stage4(site({ crawl: { facts: crawlOf(more), rawId: "crawl", at: AT }, ...rest }));
    expect(walk({ orphanPages: 1, orphans: ["https://example.com/x"] }).of("orphan_pages")).toMatchObject({ state: "wrong", rawId: "crawl" });
    expect(walk({ orphanPages: 1, stopped: "limit_exceeded" }).of("orphan_pages").state).toBe("unknown");
    expect(walk({ stopped: "force_stopped" }).of("broken_links").state).toBe("unknown");
    expect(walk({ stopped: null }).of("titles_repeated").state).toBe("unknown");
    expect(walk({ stopped: "limit_exceeded", brokenLinks: 1, broken: [{ to: "https://example.com/x", status: 404, from: ["https://example.com/"], count: 1 }] }).of("broken_links").state).toBe("wrong");
    expect(walk({ orphanPages: 1 }, { sitemap: { total: 5, partly: true } }).of("orphan_pages").state).toBe("unknown");
    expect(walk({ status: "forbidden_robots", read: 0 }).of("broken_links").state).toBe("unknown");
    expect(walk({ linksPartly: true }).of("broken_links").state).toBe("unknown");
    expect(stage4(site({ crawl: null })).of("titles_repeated").state).toBe("unknown");
  });
  it("[A.AP] finds pages that differ only by a city", () => {
    const text = (city: string) => `<main><h1>Naprawa</h1>${["Naprawiamy ekspresy w mieście", "Odbieramy sprzęt od klienta w mieście", "Koszt podajemy przed naprawą w mieście", "Dajemy gwarancję na każdą część w mieście", "Zapraszamy do warsztatu w mieście"].map((one) => `<p>${one} ${city}.</p>`).join("")}</main>`;
    const found = stage4(site({ pages: [pageOf(text("Kraków"), { address: "/krakow" }), pageOf(text("Gdynia"), { address: "/gdynia" })] })).of("pages_by_city");
    expect(found).toMatchObject({ state: "maybe", routes: ["/krakow", "/gdynia"] });
    expect(stage4(site()).of("pages_by_city").state).toBe("good");
  });
  it("[Q.4] looks for the page about the firm in links and in the sitemap", () => {
    const pages = [pageOf("<main><h1>Oferta</h1><p>Tekst strony o naprawach.</p></main>" + FILL)];
    expect(stage4(site({ pages })).of("about_contact")).toMatchObject({ state: "wrong", details: { pagesMissing: ["about", "contact"] } });
    expect(stage4(site({ pages, sitemap: null })).of("about_contact").state).toBe("maybe");
    expect(stage4(withOffer(pageOf("<main><h1>Wpis</h1><p>Tekst wpisu.</p></main>" + FILL, { address: "/blog/a", kind: "post" }))).of("article_signed")).toMatchObject({ state: "wrong", details: { lacks: ["author", "date"] } });
  });
  it("[F4.4] never calls a long title a flaw", () => {
    const page = pageOf(GOOD);
    page.reading!.titleHas = { length: 140, service: true, city: true, number: false };
    expect(stage4(withOffer(page)).of("meta_guidance").state).toBe("note");
    expect(stage4(withOffer(page)).of("page_elements").state).toBe("good");
  });
  it("says that nothing is wrong only of every studied page", () => {
    const unread = { ...pageOf(GOOD, { address: "/inna" }), reading: null, card: null, lighthouse: null };
    const found = stage4(site({ pages: [...site().pages, unread] }));
    for (const code of ["page_outline", "data_broken", "accessibility"] as const) expect(found.of(code).state).toBe("unknown");
  });
  it("is a gap when the offer has no structure at all", () => {
    expect(stage4(withOffer(pageOf("<p>Zapraszamy do nas.</p>" + FILL, { head: "", h1: 0 })))).toMatchObject({ verdict: "gap" });
    expect(stage4(withOffer({ ...pageOf(GOOD), reading: null, card: null }))).toMatchObject({ verdict: null });
  });
});

describe("stage 5", () => {
  const cited = [rival("a.example", GOOD), rival("b.example", GOOD)];
  const PLAIN = `<main><h1>Naprawa ekspresów</h1><p>${"Zapraszamy wszystkich klientów do naszego warsztatu w centrum miasta. ".repeat(4)}</p></main>`;
  it("works with something the cited competitors lack, and with citations", () => expect(stage5(site({ firms: [rival("a.example", PLAIN), rival("b.example", PLAIN)] }))).toMatchObject({ verdict: "works" }));
  it("is partial when the cited competitors have all that we have", () => {
    const same = cited.map((one) => ({ ...one, reading: pageOf(GOOD).reading }));
    const found = stage5(site({ firms: same }));
    expect(found.of("ahead_of_cited").state).toBe("note");
    expect([found.verdict, found.first]).toEqual(["partial", "ahead_of_cited"]);
  });
  it("does not compare with a competitor whose page shows no text", () => expect(stage5(site({ firms: [cited[0], rival("c.example", "<div id=app></div>")] })).of("behind_cited").state).toBe("unknown"));
  it("[W6.4] names what two cited competitors have and we lack", () => {
    const bare = pageOf("<main><h1>Naprawa ekspresów</h1><p>Naprawa trwa 2 dni.</p></main>" + FILL);
    expect(stage5(withOffer(bare, { firms: cited })).of("behind_cited")).toMatchObject({ state: "wrong", details: { features: ["price", "faq"] } });
    expect(stage5(withOffer(bare, { firms: cited.slice(1) })).of("behind_cited").state).toBe("unknown");
    expect(stage5(withOffer(bare, { firms: cited, answers: { ...site().answers!, read: 1 } })).of("behind_cited").state).toBe("unknown");
  });
  it("[F2.3] compares the form of the offer, and keeps the unknown apart", () => expect(featuresOf(cited[0])).toEqual({ price: true, faq: true, reviews: false, data: false, table: false, numbers: true, differentiator: null }));
  it("is a gap without numbers and without a differentiator", () => {
    const plain = (address: string, kind: ContentPage["kind"]) => pageOf("<main><h1>Naprawa</h1><p>Zapraszamy do nas.</p></main>" + FILL, { address, kind, points: 0 });
    expect(stage5(site({ pages: [plain("/", "home"), plain("/oferta", "offer"), plain("/o-nas", "about")] }))).toMatchObject({ verdict: "gap", first: "no_numbers" });
    // Without the page about the firm nobody can say that it is nowhere.
    expect(stage5(site({ pages: [plain("/", "home"), plain("/oferta", "offer")] })).of("no_differentiator").state).toBe("unknown");
  });
  it("[T.2] counts only questions that were held against the pages", () => {
    const topic = (state: "yes" | "no" | null) => ({ id: `${state}`, question: "Ile?", state, page: null, quote: null, missing: null });
    expect(stage5(site({ topics: [topic("yes"), topic("no"), topic(null)] })).of("questions_unanswered")).toMatchObject({ state: "note", details: { open: 1, checked: 2, bank: 3 } });
    expect(stage5(site({ topics: [topic("yes"), topic(null)] })).of("questions_unanswered").state).toBe("unknown");
    expect(stage5(site({ topics: [topic(null)] })).of("questions_unanswered").state).toBe("unknown");
  });
  it("[F7.5] shows speed with the number of measurements and never as a flaw", () => expect(stage5(site()).of("speed")).toMatchObject({ state: "note", details: { times: 1 } }));
  it("[R.14] judges the run anew with what members corrected in the answers and in the register", () => {
    const wrong = { type: "price", quote: "150 zł", value: "150 zł", subject: "Naprawa ekspresów", known: "200 zł", answers: 2 };
    const held = { ...site().answers!, wrong: 1, sought: [wrong], onSite: [{ ...wrong, page: "/oferta", rawId: "raw", sentence: "Naprawa 150 zł.", named: true }], disagreements: 2 };
    const now = (said: (typeof wrong)[], disagreements = 0) => stage4(site({ answers: heldNow(held, { said: { valid: 4, read: 4, wrong: said }, disagreements }) }));
    expect(now([wrong], 2).of("answer_from_page").state).toBe("wrong");
    expect([now([]).of("answer_from_page").state, now([]).of("facts_disagree").state]).toEqual(["good", "good"]);
    // One that was found wrong only now was looked for on no page.
    expect(now([{ ...wrong, value: "90 zł" }]).of("answer_from_page").state).toBe("unknown");
  });
  it("own pages nobody cites are partial, not a flaw", () => expect(stage5(site({ firms: cited, answers: { ...site().answers!, ownCited: 0 } }))).toMatchObject({ verdict: "partial", first: "own_cited" }));
});

describe("what the second review of the measurements asked for", () => {
  const offer = (body: string, head = DATA) => withOffer(pageOf(body + FILL, { head }));
  it("does not say that prices agree when one could not be compared", () => {
    expect(stage4(offer("<main><h1>Naprawa ekspresów</h1><p>Naprawa ekspresów 200 zł netto.</p></main>")).of("price_in_data").state).toBe("unknown");
  });
  it("does not judge an own page without text", () => {
    const content = withOffer(pageOf("<div id=app></div>"), { firms: [rival("a.example", GOOD), rival("b.example", GOOD)] });
    expect(stage4(content).verdict).toBeNull();
    expect(stage5(content).of("no_numbers").state).toBe("unknown");
    expect(stage5(content).of("behind_cited").state).toBe("unknown");
  });
  it("takes no data, table or questions for something the others lack, and the model alone for a question", () => {
    const same = (points: 0 | 2) => ({ ...rival("a.example", GOOD), reading: pageOf(GOOD).reading, card: pageOf(GOOD, { points }).card });
    const bare = (points: 0 | 2) => [same(points), { ...same(points), firmId: "b" }].map((one) => ({ ...one, reading: { ...one.reading!, data: { ...one.reading!.data, blocks: 0 }, faq: { count: 0, examples: [] } } }));
    expect(stage5(site({ firms: bare(2) })).of("ahead_of_cited").state).toBe("note");
    const found = stage5(site({ firms: bare(0) }));
    expect([found.of("ahead_of_cited").state, found.verdict, found.first]).toEqual(["maybe", "partial", "ahead_of_cited"]);
  });
  it("judges accessibility by the offers that were measured", () => {
    const pages = ["a", "b", "c", "d"].map((name, i) => ({ ...pageOf(GOOD, { address: `/${name}` }), ...(i === 3 && { lighthouse: null }) }));
    expect(stage4(site({ pages })).of("accessibility").state).toBe("good");
  });
  it("takes the pages that the sitemap names for there", () => {
    const content = site({ pages: [pageOf(`<main><h1>Oferta</h1></main>${FILL}`)], sitemap: { total: 3, partly: false, about: true, contact: true } });
    expect(stage4(content).of("about_contact").state).toBe("good");
  });
  it("asks about an article whose author and date stand only in plain words", () => {
    const post = pageOf(`<main><h1>Wpis</h1><p>Autor: Jan Przykładowy, 12 grudnia 2026</p></main>${FILL}`, { address: "/blog/a", kind: "post", head: "" });
    expect(stage4(withOffer(post)).of("article_signed").state).toBe("maybe");
  });
  it("does not say that the data hold every price when a price has no currency", () => {
    const head = '<script type="application/ld+json">{"@type":"Offer","name":"Naprawa ekspresów","price":"200"}</script>';
    expect(stage4(offer("<main><h1>Naprawa ekspresów</h1><p>Naprawa ekspresów 200 zł.</p></main>", head)).of("price_in_data").state).toBe("unknown");
  });
});
