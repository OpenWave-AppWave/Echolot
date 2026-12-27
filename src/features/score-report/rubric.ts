import type { Check, JudgedRun, JudgedStage, OnOffer, StageVerdict } from "@/features/site-audit/server";

// How many of three points a stage has. The table below is the only place that says it, and no language model takes part.

/** Raised with every change of what gives points, a word, a weight or a bottleneck: older results keep theirs. */
export const RULES_VERSION = 4;
/** The first version that denies nothing on half a reading. What was counted before it is read again from what is stored. */
export const READING_VERSION = 3;
export const STAGES = [1, 2, 3, 4, 5] as const;
export type Stage = (typeof STAGES)[number];
export type Points = 0 | 1 | 2 | 3;
/** What was seen of one condition. `raw`: the stored answer it stands on. */
export type Seen = Pick<Check<string>, "code" | "state" | "details" | "routes" | "rawId">;
/** `decided`: what gave the points. `missing`: what keeps the stage from its third point. `unread`: why there are no points, or what only somebody with access can see. */
export type StagePoints = { stage: Stage; verdict: StageVerdict; points: Points | null; decided: Seen[]; missing: string[]; unread: string[] };

/** Of the chosen phrases, so many in the first ten are a part of them and not a single one. */
const PART = { phrases: 2, of: 4 };
/** Percent of the points of the card, of the weakest page that sells. */
const CARD = { some: 60, full: 85 };
const SHOWN = 3;

/** Null: nobody read it. It is then taken at its worst and at its best, and points stand only when both give the same. */
type Condition = { code: string; holds: boolean | null; seen?: Seen };
/** `zero`: one that holds is enough. `two`: one group that holds whole. `three`: all of them. What is left has one point. */
type Row = { zero?: Condition[]; two: Condition[][]; three: Condition[] };

function reader({ checks, verdict, first }: JudgedStage<string>) {
  const stateOf = (code: string) => checks.find((one) => one.code === code)?.state ?? "unknown";
  const when = (met: Check["state"][], open: Check["state"][] = ["unknown"]) => (code: string): Condition => ({ code, holds: met.includes(stateOf(code)) ? true : open.includes(stateOf(code)) ? null : false });
  /** Only what was seen to be wrong: whether it was read changes nothing. */
  const wrong = (fits: (check: Check<string>) => boolean = () => true) => checks.filter((one) => one.state === "wrong" && fits(one)).map(({ code }): Condition => ({ code, holds: false }));
  return { stateOf, wrong, good: when(["good"]), fine: when(["good", "note"]), when, /** What keeps the word of the stage below "works". */ named: verdict === "partial" && first ? [{ code: first, holds: false }] : [] };
}

/** Without these there is no whole content for a bot, or it is a serious flaw: one that fails leaves one point. */
const CONTENT = ["page_status", "robots_unreadable", "robots_blocks_bot", "bot_refused", "noindex", "snippet_blocked", "page_empty", "same_everywhere", "content_needs_js", "no_https"];
/** What makes a gap of stage 3 by itself, so that one nobody read may be one. */
const EMPTY = ["page_empty", "noindex", "bot_refused", "robots_unreadable"];
/** The rest of the list that the third point of stage 3 needs. */
const SMALL = ["title", "description", "canonical", "canonical_differs", "sitemap_missing", "sitemap_unlisted", "sitemap_route_missing", "resources_blocked", "soft_404", "two_addresses"];
/** Noted or known only from inside: they change the points only when the word of the stage rests on them. */
const APART = ["real_bot_access", "cloudflare_training", "google_extended", "llms", "markdown"];

const onOffer = (code: string, { holds, address, quote }: OnOffer, more: Seen["details"] = {}): Condition => ({ code, holds, seen: { code, state: holds ? "good" : holds === null ? "unknown" : "wrong", details: { ...(quote && { sentences: [quote] }), ...more }, routes: address ? [address] : [], rawId: null } });

const RUBRIC: { [Key in keyof Omit<JudgedRun, "businessType">]-?: (judged: NonNullable<JudgedRun[Key]>, type: JudgedRun["businessType"]) => Row } = {
  // 0 not in Google · 1 an old title there · 2 current in Google · 3 current in Bing too, and assistants cite today's pages
  index(judged) {
    const { good, fine } = reader(judged);
    const missing = good("google_missing");
    const current = [missing, good("google_title_old")];
    // A title that Google wrote from the page itself proves neither that its copy is old nor that it is today's.
    if (judged.checks.some(({ code, state }) => code === "google_title_old" && state === "note")) current[1].holds = null;
    // What is current in Google has its two points. What nobody could see elsewhere only keeps the third away.
    const elsewhere = [good("bing_current"), fine("cited_title_old"), good("cited_gone")].map((one) => (current.every(({ holds }) => holds) ? { ...one, holds: one.holds ?? false } : one));
    return { zero: [{ ...missing, holds: missing.holds === null ? null : !missing.holds }], two: [current], three: [...current, ...elsewhere] };
  },
  // 0 nowhere · 1 single phrases, few reviews · 2 a part of the phrases in the first ten, or reviews at the median · 3 first five, and reviews above it
  candidate(judged, type) {
    const { stateOf, good, when, wrong, named } = reader(judged);
    const { chosen, ten, mayTen } = judged.phrases;
    const isPart = (count: number) => count >= PART.phrases && count * PART.of >= chosen;
    const part = { code: "phrases_low", holds: isPart(ten) ? true : isPart(ten + mayTen) ? null : false };
    const known = { code: "business_type", holds: type ? true : null };
    // Seen in one place it is not nowhere; seen in none it may be, until each was read.
    const zero = judged.nowhere.some(({ holds }) => holds === false) ? [] : judged.nowhere.filter(({ holds }) => holds === null);
    if (type !== "local_service") return { zero, two: [[part]], three: [known, good("phrases_low"), ...named, ...wrong(({ strength }) => strength === "strong")] };
    // Without a listing there are no reviews to wait for.
    const reviews = { ...good("reviews_below_median"), ...(stateOf("listing_missing") === "wrong" && { holds: false }) };
    const { reviews: ours, median } = judged.checks.find(({ code }) => code === "reviews_below_median")?.details ?? {};
    const above = { ...reviews, holds: reviews.holds && Number(ours) > Number(median) };
    return { zero, two: [[part], [reviews]], three: [good("phrases_low"), when(["good"], ["unknown", "maybe", "note"])("listing_missing"), above, when(["good", "note"], ["unknown", "maybe"])("listing_twice"), ...named, ...wrong(({ strength }) => strength === "strong")] };
  },
  // 0 bots get nothing · 1 a serious flaw, a blocked bot, one title for all pages · 2 small flaws · 3 the whole list
  access(judged) {
    const { good, wrong, stateOf, named } = reader(judged);
    const flaws = wrong(({ code }) => !APART.includes(code));
    const serious = [...CONTENT.map(good), ...wrong(({ code, strength }) => strength === "strong" && !APART.includes(code)), ...named];
    // Unknown here means only that a page has no structured data, which the next stage judges.
    const zero = EMPTY.map((code): Condition => ({ code, holds: stateOf(code) === "unknown" ? null : false }));
    return { zero, two: [serious], three: [...serious, ...SMALL.map(good), { code: "data_by_script", holds: stateOf("data_by_script") !== "maybe" }, ...flaws] };
  },
  // 0 no structure, broken data · 1 headings only · 2 the card from 60 %, valid data · 3 the card from 85 %, data that agree, no barrier
  understanding(judged) {
    const { good, fine, wrong, named } = reader(judged);
    const { card } = judged;
    const from = (percent: number): Condition => ({ code: "card_low", holds: !card ? null : card.atLeast >= percent ? true : card.atMost >= percent ? null : false });
    const valid = good("data_broken");
    return {
      zero: [{ ...valid, holds: valid.holds === null ? null : !valid.holds }],
      two: [[from(CARD.some), good("data_none"), valid]],
      three: [from(CARD.full), good("data_none"), valid, fine("price_in_data"), good("facts_disagree"), fine("answer_from_page"), good("accessibility"), ...named, ...wrong(({ code, strength }) => strength === "strong" || ["data_entity", "price_in_file"].includes(code))],
    };
  },
  // 0 no figure and nothing of its own · 1 facts without a price · 2 prices and the process · 3 facts the cited ones lack, and it is cited
  citation(judged) {
    const { good, named } = reader(judged);
    const price = onOffer("price_shown", judged.offer.price);
    // Code found the quote on the page; that it describes the process is what the model says.
    const process = onOffer("process_shown", judged.offer.process, { proposed: "process" });
    return { two: [[price, process]], three: [price, ...["no_numbers", "no_differentiator", "behind_cited", "own_cited", "ahead_of_cited"].map(good), ...named] };
  },
};
const STAGE_OF = { index: 1, candidate: 2, access: 3, understanding: 4, citation: 5 } as const satisfies Record<keyof typeof RUBRIC, Stage>;

function pointsFor({ zero = [], two, three }: Row, isWorst: boolean): Points {
  const holds = (one: Condition) => one.holds ?? !isWorst;
  if (zero.some(({ holds: is }) => is ?? isWorst)) return 0;
  if (three.every(holds)) return 3;
  return two.some((group) => group.every(holds)) ? 2 : 1;
}
const codesOf = (all: Condition[], holds: boolean | null) => [...new Set(all.filter((one) => one.holds === holds).map(({ code }) => code))];

function stageOf(stage: Stage, judged: JudgedStage<string> | null, row: Row | null): StagePoints {
  if (!judged || !row) return { stage, verdict: null, points: null, decided: [], missing: [], unread: [] };
  const { verdict, first, checks } = judged;
  const zero = [...(verdict === "gap" ? [{ code: first ?? "", holds: true as boolean | null }] : []), ...(row.zero ?? [])];
  const [worst, best] = [pointsFor({ ...row, zero }, true), pointsFor({ ...row, zero }, false)];
  // Works needs its whole list; a word of "partial" never has three points, because what gave it is on the list.
  const isRead = verdict !== null && (verdict !== "needs_access" || stage === 1);
  const points = isRead && worst === best ? worst : null;
  const all = [...zero.map((one) => ({ ...one, holds: one.holds === null ? null : !one.holds })), ...row.two.flat(), ...row.three];
  // What only somebody inside can see is no flaw, and neither is what nobody saw at stage 1.
  const failed = Map.groupBy(codesOf(all, false), (code) => {
    const state = checks.find((one) => one.code === code)?.state;
    return state === "access" || (stage === 1 && state === "unknown") ? state : "wrong";
  });
  const [shut, wrong] = [failed.get("access") ?? failed.get("unknown") ?? [], failed.get("wrong") ?? []];
  const missing = wrong.slice(0, SHOWN);
  const open = codesOf(all, null);
  // The word may wait for something that gives no points.
  const waiting = verdict === "needs_access" && first ? [first] : open.length ? open : checks.filter(({ state, strength }) => (state === "unknown" || state === "maybe") && strength !== "cheap").map(({ code }) => code);
  const why = points === 0 ? zero.filter(({ holds }) => holds) : points === 3 ? row.three : points === 2 ? row.two.find((group) => group.every(({ holds }) => holds))! : points === 1 ? row.two.flat().filter(({ holds }) => holds === false) : [];
  const seenOf = ({ code, seen }: Condition): Seen[] => {
    const check = seen ?? checks.find((one) => one.code === code);
    return check ? [{ code, state: check.state, details: check.details, routes: check.routes, rawId: check.rawId }] : [];
  };
  return {
    stage, points,
    // The word follows the points at both ends.
    verdict: points === 0 ? "gap" : points === 3 ? "works" : verdict,
    decided: [...new Map(why.map((one) => [one.code, one])).values()].flatMap(seenOf),
    missing: points === 3 ? [] : missing,
    unread: points === null ? waiting : shut,
  };
}

/** The points of all five stages, from the top. */
export function stagesOf(judged: JudgedRun): StagePoints[] {
  const { businessType: type, index, candidate, access, understanding, citation } = judged;
  return [
    stageOf(STAGE_OF.index, index, index && RUBRIC.index(index, type)),
    stageOf(STAGE_OF.candidate, candidate, candidate && RUBRIC.candidate(candidate, type)),
    stageOf(STAGE_OF.access, access, access && RUBRIC.access(access, type)),
    stageOf(STAGE_OF.understanding, understanding, understanding && RUBRIC.understanding(understanding, type)),
    stageOf(STAGE_OF.citation, citation, citation && RUBRIC.citation(citation, type)),
  ];
}
