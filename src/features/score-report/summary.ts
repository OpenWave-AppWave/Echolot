import { type AnswerNow, figure, isRepeated, saidIn } from "@/features/answers/server";
import { numbersIn } from "@/lib/text";
import type { Platform } from "@/platform/db/answer-kinds";
import type { Proposal } from "./proposals";
import type { Stage, StagePoints } from "./rubric";
import { type Bottleneck, bottleneckOf } from "./score";

// What the three sentences of a result say: what assistants say of the firm, where the website stops, what to do first.
// No language model takes part, and the words around these values are texts of the app.

/** `text`: the words that stand in the answer, cut at a word when they are long. `verdict`: null when it is no wrong statement. `known`: what the register says instead. */
export type Quote = { answerId: string; platform: Platform; text: string; isCut: boolean; verdict: "stale" | "invented" | null; known: string | null };
type Fraction = { hits: number; of: number };
/** Of answers to buying questions that searched the web, as the figures count them. `few`: no question has its three answers. */
type Buying = { state: "known"; recommended: Fraction; named: Fraction } | { state: "few"; of: number } | { state: "none" };
const LEFT_OUT = ["unread", "refused", "uncertain"] as const;
export type Summary<T> = {
  said: {
    buying: Buying;
    /** Null: no answer speaks of the firm, or none can be quoted. */
    quote: Quote | null;
    /** Answers to all questions of which it is known whether they speak of the firm, and whether one does. */
    counted: number;
    isNamed: boolean;
    /** The rest of the answers, by what keeps them out. */
    leftOut: { why: (typeof LEFT_OUT)[number]; count: number }[];
  };
  stops: Bottleneck;
  /** `lifts`: the stage it can lift, with its points at point zero. It promises no result. Null: nothing can be done now. */
  first: { task: T; lifts: { stage: Stage; points: 0 | 1 | 2 } | null } | null;
  /** Tasks that wait until the website is in the search engines and lets the bots in. */
  waiting: number;
};

const LONGEST = 300;
/** Where the value stands in the words: as it is written, or as the same number written another way. */
function placeOf(text: string, value: string): { at: number; length: number } {
  const at = text.toLowerCase().indexOf(value.toLowerCase());
  if (value && at >= 0) return { at, length: value.length };
  const numbers = numbersIn(value);
  const same = [...text.matchAll(/\d+(?:[\s.,]\d+)*/g)].find(([one]) => numbersIn(one).some((number) => numbers.includes(number)));
  return same ? { at: same.index, length: same[0].length } : { at: 0, length: 0 };
}
/** At most 300 signs, whole words, with the value among them. */
function cut(text: string, value = "") {
  if (text.length <= LONGEST) return { text, isCut: false };
  const { at, length } = placeOf(text, value);
  // Room for the sign or two that stand right behind the value.
  const isEarly = at + length <= LONGEST - 20;
  const from = isEarly ? 0 : Math.max(0, at - Math.max(0, Math.floor((LONGEST - length) / 2)));
  const start = from && from < at ? Math.min(at, from + /^\S*\s*/.exec(text.slice(from))![0].length) : from;
  const rest = text.slice(start);
  const kept = rest.length <= LONGEST ? rest : rest.slice(0, LONGEST + 1).replace(/\s+\S*$/, "").slice(0, LONGEST);
  return { text: `${start ? "…" : ""}${kept}${kept.length < rest.length ? "…" : ""}`, isCut: true };
}

/** A wrong statement about the firm first, then what an answer says of it: asked by name, then by what it sells. */
function quoteFrom(answers: AnswerNow[]): Quote | null {
  const wrong = answers.filter(({ outcome }) => outcome.standing === "ours").flatMap((one) => one.statements.flatMap(({ quote, value, verdict, priceOf, known }) => ((verdict === "stale" || verdict === "invented") && (!priceOf || priceOf === "firm") ? [{ one, quote, value, verdict, known: known?.value ?? null }] : [])));
  const told = (["brand", "buying"] as const).flatMap((basket) => (["ours", "unknown"] as const).flatMap((standing) => answers.flatMap((one) => (one.basket === basket && one.outcome.standing === standing && one.quote ? [{ one, quote: one.quote, value: "", verdict: null, known: null }] : []))));
  const found = [...wrong, ...told].find(({ one, quote }) => saidIn(one.text)(quote));
  return found ? { answerId: found.one.id, platform: found.one.platform, ...cut(found.quote, found.value), verdict: found.verdict, known: found.known } : null;
}

function buyingOf(answers: AnswerNow[]): Buying {
  const searched = answers.filter(({ basis }) => basis !== "memory");
  const recommended = figure("answers_recommended", searched, "searched");
  if (!recommended.of) return { state: "none" };
  return isRepeated("answers_recommended", searched) ? { state: "known", recommended, named: figure("buying_presence", searched, "searched") } : { state: "few", of: recommended.of };
}

export function summaryOf<T extends Pick<Proposal, "stage">>({ answers, stages, first, waiting }: { answers: AnswerNow[]; stages: StagePoints[]; first: T | null; waiting: number }): Summary<T> {
  const leftOut = LEFT_OUT.flatMap((why) => {
    const count = answers.filter(({ outcome }) => outcome.standing === why).length;
    return count ? [{ why, count }] : [];
  });
  const lifted = stages.find(({ stage }) => stage === first?.stage);
  return {
    said: {
      buying: buyingOf(answers),
      quote: quoteFrom(answers),
      counted: answers.length - leftOut.reduce((all, { count }) => all + count, 0),
      isNamed: answers.some(({ outcome }) => outcome.standing === "ours" || outcome.standing === "unknown"),
      leftOut,
    },
    stops: bottleneckOf(stages),
    first: first && { task: first, lifts: lifted && lifted.points !== null && lifted.points !== 3 ? { stage: lifted.stage, points: lifted.points } : null },
    waiting,
  };
}
