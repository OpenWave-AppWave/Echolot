import { describe, expect, it } from "vitest";
import type { Check, JudgedRun, JudgedStage, OnOffer, StageVerdict } from "@/features/site-audit/server";
import { type Points, stagesOf } from "./rubric";

type State = Check["state"];
/** Checks by hand: a state, or a state with more about it. */
type States = Record<string, State | (Partial<Check<string>> & { state: State })>;
const checks = (states: States) => Object.entries(states).map(([code, one]) => ({ code, strength: "medium", details: {}, routes: [], rawId: "raw", ...(typeof one === "string" ? { state: one } : one) }));
const judged = (verdict: StageVerdict, states: States, first: string | null = null) => ({ verdict, first, checks: checks(states) }) as unknown as JudgedStage<never>;
const good = (...codes: string[]): States => Object.fromEntries(codes.map((code) => [code, "good"]));
const none: JudgedRun = { businessType: "national_service", index: null, candidate: null, access: null, understanding: null, citation: null };
const only = (more: Partial<JudgedRun>, stage: number) => stagesOf({ ...none, ...more })[stage - 1];

const INDEX = { ...good("google_missing", "google_title_old", "cited_title_old", "cited_gone"), bing_current: "access" } satisfies States;
const index = (verdict: StageVerdict, more: States = {}, first: string | null = null) => only({ index: judged(verdict, { ...INDEX, ...more }, first) }, 1);

describe("[W8a] stage 1", () => {
  it("0: not in Google", () => expect(index("gap", { google_missing: "wrong", google_title_old: "unknown" }, "google_missing")).toMatchObject({ points: 0, verdict: "gap", decided: [{ code: "google_missing", state: "wrong", rawId: "raw" }] }));
  it("1: an old title in Google", () => expect(index("partial", { google_title_old: "wrong" }, "google_title_old")).toMatchObject({ points: 1, verdict: "partial", decided: [{ code: "google_title_old" }] }));
  it("2: current in Google while Bing needs access, which is no flaw and is named as not looked at", () => {
    expect(index("needs_access", {}, "bing_current")).toMatchObject({ points: 2, verdict: "needs_access", missing: [], unread: ["bing_current"] });
    expect(index("partial", { cited_gone: "wrong" }, "cited_gone")).toMatchObject({ points: 2, missing: ["cited_gone"], unread: ["bing_current"] });
  });
  it("3: current in both, and assistants cite today's pages", () => expect(index("needs_access", { bing_current: "good" })).toMatchObject({ points: 3, verdict: "works", missing: [] }));
  it("[W4c] 2: nobody has compared the titles in Bing, or no assistant cites the website: no flaw, no third point, and no lost points either", () => {
    expect(index("partial", { bing_current: "unknown" }, "bing_current")).toMatchObject({ points: 2, verdict: "partial", missing: [], unread: ["bing_current"] });
    expect(index("partial", { bing_current: "good", cited_title_old: "unknown", cited_gone: "unknown" }, "cited_title_old")).toMatchObject({ points: 2, missing: [], unread: ["cited_title_old", "cited_gone"] });
    // What only an access would show is named alone.
    expect(index("needs_access", { cited_gone: "unknown" }, "bing_current")).toMatchObject({ points: 2, unread: ["bing_current"] });
    expect(index("partial", { bing_current: "wrong" }, "bing_current")).toMatchObject({ points: 2, verdict: "partial", missing: ["bing_current"], unread: [] });
    expect(index("works", { bing_current: "good" })).toMatchObject({ points: 3, verdict: "works" });
    expect(index(null, { google_title_old: "unknown", bing_current: "unknown" })).toMatchObject({ points: null, unread: ["google_title_old", "bing_current"] });
  });
  it("an old or gone page at an assistant takes the third point and not the second", () => {
    for (const code of ["cited_title_old", "cited_gone"]) expect(index("partial", { bing_current: "good", [code]: "wrong" }, code), code).toMatchObject({ points: 2, missing: [code] });
    expect(index("partial", { google_title_old: "wrong", cited_gone: "wrong" }, "google_title_old").points).toBe(1);
  });
  it("has no points when nobody could compare a title, and says so", () => {
    expect(index(null, { google_title_old: "unknown" })).toMatchObject({ points: null, unread: ["google_title_old"] });
    expect(index(null, { google_title_old: "note" })).toMatchObject({ points: null, unread: ["google_title_old"] });
    // It is old in Google, whatever else was not read.
    expect(index("partial", { google_title_old: "wrong", cited_gone: "unknown" }, "google_title_old").points).toBe(1);
  });
});

const counts = (ten: number, more = {}) => ({ chosen: 12, read: 12, ten, hit: 0, mayHit: 0, mayTen: 0, ...more });
const reviews = (ours: number, median: number): States => ({ reviews_below_median: { state: ours < median ? "wrong" : "good", strength: "strong", details: { reviews: ours, median } } });
const candidate = (type: JudgedRun["businessType"], verdict: StageVerdict, phrases: ReturnType<typeof counts>, states: States, first: string | null = null, nowhere: NonNullable<JudgedRun["candidate"]>["nowhere"] = []) => only({ businessType: type, candidate: { ...judged(verdict, states, first), phrases, nowhere } }, 2);
const LISTED = good("listing_missing", "listing_twice");

describe("[W8a] stage 2", () => {
  it("0: nowhere", () => expect(candidate("local_service", "gap", counts(0), { phrases_low: "wrong", listing_missing: "wrong" }, "listing_missing")).toMatchObject({ points: 0, verdict: "gap", decided: [{ code: "listing_missing" }] }));
  it("1: single phrases, and reviews below the median", () => {
    expect(candidate("national_service", "partial", counts(2), { phrases_low: "wrong" }, "phrases_low").points).toBe(1);
    expect(candidate("local_service", "partial", counts(1), { phrases_low: "wrong", ...LISTED, ...reviews(10, 30) }, "phrases_low").points).toBe(1);
  });
  it("2: a part of the phrases in the first ten, or reviews at the median", () => {
    expect(candidate("national_service", "partial", counts(3), { phrases_low: "wrong" }, "phrases_low")).toMatchObject({ points: 2, decided: [{ code: "phrases_low" }] });
    expect(candidate("local_service", "partial", counts(0), { phrases_low: "wrong", ...LISTED, ...reviews(30, 30) }, "phrases_low")).toMatchObject({ points: 2, decided: [{ code: "reviews_below_median" }] });
  });
  it("3: the first five for buying phrases, and for a local firm more reviews than the median", () => {
    expect(candidate("national_service", "works", counts(9), good("phrases_low")).points).toBe(3);
    expect(candidate("local_service", "works", counts(9), { ...good("phrases_low"), ...LISTED, ...reviews(31, 30) }).points).toBe(3);
  });
  it("may be nowhere while no phrase shows the firm and the database or the listing was not read", () => {
    const with_ = (labs: boolean | null, listing: boolean | null) => candidate("local_service", "partial", counts(0), { phrases_low: "wrong", ...reviews(3, 30) }, "phrases_low", [{ code: "phrases_low", holds: true }, { code: "labs_visibility", holds: labs }, { code: "listing_missing", holds: listing }]);
    expect(with_(null, true)).toMatchObject({ points: null, unread: expect.arrayContaining(["labs_visibility"]) });
    expect(with_(true, null)).toMatchObject({ points: null, unread: expect.arrayContaining(["listing_missing"]) });
    // Seen in one place, the firm is somewhere.
    expect([with_(false, null).points, with_(null, false).points]).toEqual([1, 1]);
  });
  it("reviews exactly at the median are not above it, although the word is works", () => expect(candidate("local_service", "works", counts(9), { ...good("phrases_low"), ...LISTED, ...reviews(30, 30) })).toMatchObject({ points: 2, verdict: "works", missing: ["reviews_below_median"] }));
  it("many phrases outweigh few reviews for the second point and not for the third", () => expect(candidate("local_service", "partial", counts(9), { ...good("phrases_low"), ...LISTED, ...reviews(3, 30) }, "reviews_below_median").points).toBe(2));
  it("reviews mean nothing for a firm that does not sell where people live", () => expect(candidate("national_service", "partial", counts(0), { phrases_low: "wrong", ...reviews(90, 30) }, "phrases_low").points).toBe(1));
  it("a contradiction in the contact keeps the third point back", () => expect(candidate("national_service", "partial", counts(9), { ...good("phrases_low"), contact_differs: { state: "wrong", strength: "strong" } }, "contact_differs")).toMatchObject({ points: 2, missing: ["contact_differs"] }));
  it("phrases that were not read are counted at their worst and at their best", () => {
    const with_ = (ten: number, mayTen: number) => candidate("national_service", "partial", counts(ten, { mayTen }), { phrases_low: "wrong" }, "phrases_low");
    expect(with_(1, 2)).toMatchObject({ points: null, unread: ["phrases_low"] });
    expect(with_(1, 1).points).toBe(1);
    expect(with_(3, 2).points).toBe(2);
  });
  it("without a listing there are no reviews to wait for", () => expect(candidate("local_service", "partial", counts(1), { phrases_low: "wrong", listing_missing: { state: "wrong", strength: "strong" }, reviews_below_median: "unknown" }, "listing_missing").points).toBe(1));
  it("names the reviews that were not read, and the kind of firm nobody gave", () => {
    expect(candidate("local_service", null, counts(9), { ...good("phrases_low"), ...LISTED, reviews_below_median: "unknown" })).toMatchObject({ points: null, unread: ["reviews_below_median"] });
    expect(candidate(null, null, counts(9), good("phrases_low"))).toMatchObject({ points: null, unread: ["business_type"] });
  });
});

const WHOLE = good("page_status", "robots_unreadable", "robots_blocks_bot", "bot_refused", "noindex", "snippet_blocked", "page_empty", "same_everywhere", "content_needs_js", "title", "description", "canonical", "canonical_differs", "sitemap_missing", "sitemap_unlisted", "sitemap_route_missing", "data_by_script", "no_https", "soft_404", "two_addresses", "resources_blocked");
const access = (verdict: StageVerdict, more: States = {}, first: string | null = null) => only({ access: judged(verdict, { ...WHOLE, real_bot_access: { state: "access", strength: "strong" }, cloudflare_training: { state: "access", strength: "strong" }, google_extended: "note", llms: "note", markdown: "note", ...more }, first) }, 3);

describe("[W8a] stage 3", () => {
  it("0: bots get nothing", () => expect(access("gap", { page_empty: { state: "wrong", strength: "strong" } }, "page_empty")).toMatchObject({ points: 0, decided: [{ code: "page_empty" }] }));
  it("1: a serious flaw, or one title for all pages", () => {
    expect(access("partial", { content_needs_js: { state: "wrong", strength: "strong" } }, "content_needs_js").points).toBe(1);
    expect(access("partial", { title: "wrong" }, "title").points).toBe(1);
    expect(access("partial", { next_internal_host: { state: "wrong", strength: "strong" } }, "next_internal_host")).toMatchObject({ points: 1, decided: [{ code: "next_internal_host" }] });
  });
  it("2: only small flaws, and the word stays works", () => {
    expect(access("works", { sitemap_unlisted: "wrong", canonical: "wrong" })).toMatchObject({ points: 2, verdict: "works", missing: ["canonical", "sitemap_unlisted"] });
    expect(access("works", { redirect_chain: "wrong" }).missing).toEqual(["redirect_chain"]);
    expect(access("works", { data_by_script: "maybe" }).points).toBe(2);
  });
  it("3: the whole list, without what only the owner can see and what is only noted", () => expect(access("works")).toMatchObject({ points: 3, missing: [] }));
  it("one blocked bot leaves at most one point, also a bot that comes when a person asks", () => expect(access("partial", { robots_blocks_bot: "wrong", sitemap_missing: "wrong" }, "robots_blocks_bot").points).toBe(1));
  it("a small flaw decides although another small thing was not read, and alone what was not read leaves no points", () => {
    expect(access("works", { sitemap_missing: "unknown", title: "wrong" }).points).toBe(2);
    expect(access("works", { sitemap_missing: "unknown" })).toMatchObject({ points: null, unread: ["sitemap_missing"] });
    // Pages without structured data leave this one open, and the next stage judges them.
    expect(access("works", { data_by_script: "unknown", hreflang_missing: "unknown" }).points).toBe(3);
  });
  it("may be a gap while nobody knows whether pages are empty, closed or refused, whatever else is wrong", () => {
    const flaw = { content_needs_js: { state: "wrong", strength: "strong" } } satisfies States;
    expect(access("partial", flaw, "content_needs_js").points).toBe(1);
    for (const code of ["page_empty", "noindex", "bot_refused", "robots_unreadable"]) expect(access("partial", { ...flaw, [code]: "unknown" }, "content_needs_js"), code).toMatchObject({ points: null, unread: [code] });
  });
  it("an address, a missing page or a file that nobody looked at may keep the third point back", () => {
    for (const code of ["no_https", "soft_404", "two_addresses", "resources_blocked"]) expect(access("works", { [code]: "unknown" }), code).toMatchObject({ points: null, unread: [code] });
    // A small flaw keeps it back anyway, and no https at all would be a serious one.
    expect(access("works", { title: "wrong", soft_404: "unknown" }).points).toBe(2);
    expect(access("works", { title: "wrong", no_https: "unknown" }).points).toBeNull();
  });
  it("[W2.6] real bots that are refused take points as the flaw that the word rests on", () => {
    const refused = { real_bot_access: { state: "wrong", strength: "strong" } } satisfies States;
    expect(access("partial", refused, "real_bot_access")).toMatchObject({ points: 1, missing: ["real_bot_access"] });
    expect(access("gap", refused, "real_bot_access")).toMatchObject({ points: 0, decided: [{ code: "real_bot_access" }] });
    expect(access("works", { real_bot_access: "good" }).points).toBe(3);
  });
  it("has no points when our own visit was refused", () => expect(access("needs_access", { page_status: "unknown" }, "real_bot_access")).toMatchObject({ points: null, verdict: "needs_access", unread: ["real_bot_access"] }));
  it("shows at most three things that are missing", () => expect(access("works", Object.fromEntries(["title", "description", "canonical", "sitemap_missing", "soft_404"].map((code) => [code, "wrong"])) as States).missing).toHaveLength(3));
});

const CLEAR = { ...good("card_low", "data_none", "data_broken", "data_entity", "price_in_data", "answer_from_page", "facts_disagree", "accessibility", "price_in_file") };
const understanding = (verdict: StageVerdict, [atLeast, atMost]: [number, number], more: States = {}, first: string | null = null) => only({ understanding: { ...judged(verdict, { ...CLEAR, ...more }, first), card: { atLeast, atMost } } }, 4);

describe("[W8a] stage 4", () => {
  it("0: no structure", () => expect(understanding("gap", [20, 20], { data_none: "wrong" }, "data_none").points).toBe(0));
  it("[W8a] 0: broken data, whatever the card says, and the word follows the points", () => expect(understanding("partial", [95, 95], { data_broken: "wrong" }, "data_broken")).toMatchObject({ points: 0, verdict: "gap", decided: [{ code: "data_broken", state: "wrong" }] }));
  it("1: headings without data, or a card under 60 %", () => {
    expect(understanding("partial", [70, 70], { data_none: "wrong", card_low: "wrong" }, "card_low").points).toBe(1);
    expect(understanding("partial", [59, 59], { card_low: "wrong" }, "card_low").points).toBe(1);
  });
  it("2: a card from 60 % and valid data", () => expect(understanding("partial", [60, 60], { card_low: "wrong" }, "card_low")).toMatchObject({ points: 2, missing: ["card_low"] }));
  it("3: a card from 85 %, data that agree and no barrier", () => expect(understanding("works", [85, 90])).toMatchObject({ points: 3, verdict: "works" }));
  it("a full card with data that differ, or with a barrier, has two points", () => {
    expect(understanding("partial", [90, 90], { price_in_data: { state: "wrong", strength: "strong" } }, "price_in_data").points).toBe(2);
    expect(understanding("partial", [90, 90], { accessibility: { state: "wrong", strength: "strong" } }, "accessibility").points).toBe(2);
    expect(understanding("partial", [90, 90], { facts_disagree: "note" }, "facts_disagree")).toMatchObject({ points: 2, missing: ["facts_disagree"] });
  });
  it("a card that nobody could judge whole stands only when both bounds agree", () => {
    expect(understanding("partial", [50, 95], { card_low: "unknown", data_entity: "wrong" }, "data_entity")).toMatchObject({ points: null, unread: ["card_low"] });
    expect(understanding("partial", [62, 80], { card_low: "wrong" }, "card_low").points).toBe(2);
    expect(understanding(null, [62, 95], { card_low: "unknown" }).points).toBeNull();
  });
});

const on = (holds: boolean | null, quote: string | null = null): OnOffer => ({ holds, address: holds ? "/oferta" : null, quote });
const REASONS = good("no_numbers", "no_differentiator", "behind_cited", "own_cited", "ahead_of_cited");
const citation = (verdict: StageVerdict, price: OnOffer, process: OnOffer, more: States = {}, first: string | null = null) => only({ citation: { ...judged(verdict, { ...REASONS, ...more }, first), offer: { price, process } } }, 5);

describe("[W8a] stage 5", () => {
  it("0: no figure and nothing of its own", () => expect(citation("gap", on(false), on(false), { no_numbers: "wrong", no_differentiator: "maybe" }, "no_numbers").points).toBe(0));
  it("1: facts without a price on the pages that sell", () => expect(citation("partial", on(false), on(true, "Najpierw wycena."), { own_cited: "note" }, "own_cited")).toMatchObject({ points: 1, missing: ["price_shown", "own_cited"] }));
  it("2: prices and a process with its words, said to be proposed", () => {
    const stage = citation("partial", on(true, "Naprawa 200 zł."), on(true, "Najpierw wycena, potem naprawa."), { behind_cited: "wrong" }, "behind_cited");
    expect(stage).toMatchObject({ points: 2, missing: ["behind_cited"] });
    expect(stage.decided).toMatchObject([{ code: "price_shown", routes: ["/oferta"] }, { code: "process_shown", details: { sentences: ["Najpierw wycena, potem naprawa."], proposed: "process" } }]);
  });
  it("3: something that the cited ones lack, and assistants cite it", () => expect(citation("works", on(true), on(true)).points).toBe(3));
  it("the third point needs the price and not the process", () => {
    expect(citation("works", on(true), on(false)).points).toBe(3);
    expect(citation("works", on(false), on(true))).toMatchObject({ points: 1, verdict: "works", missing: ["price_shown"] });
  });
  it("prices without a process are one point when the stage does not work", () => expect(citation("partial", on(true), on(false), { own_cited: "note" }, "own_cited").points).toBe(1));
  it("names what was not read", () => {
    expect(citation(null, on(true), on(true), { behind_cited: "unknown", ahead_of_cited: "unknown", own_cited: "unknown" })).toMatchObject({ points: null, unread: ["behind_cited", "own_cited", "ahead_of_cited"] });
    expect(citation("partial", on(true), on(null), { own_cited: "note" }, "own_cited")).toMatchObject({ points: null, unread: ["process_shown"] });
  });
});

it("[R.2] a stage has one of the four words with what decided it, and a stage nobody read has none", () => {
  const stages = stagesOf({ ...none, index: judged("needs_access", INDEX, "bing_current"), access: judged("works", WHOLE) });
  expect(stages.map(({ verdict, points }) => [verdict, points])).toEqual([["needs_access", 2], [null, null], ["works", 3], [null, null], [null, null]] satisfies [StageVerdict, Points | null][]);
  for (const { points, decided } of stages) expect(decided.length > 0).toBe(points !== null);
});
