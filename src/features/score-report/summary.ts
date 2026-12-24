import { type AnswerNow, figure, saidIn } from "@/features/answers/server";
import type { Platform } from "@/platform/db/answer-kinds";
import type { Proposal } from "./proposals";
import type { Stage, StagePoints } from "./rubric";
import { type Bottleneck, bottleneckOf } from "./score";

// What the three sentences of a result say: what assistants say of the firm, where the website stops, what to do first.
// No language model takes part, and the words around these values are texts of the app.

/** `text`: the words of the answer, cut at a word when they are long. `verdict`: null when it is no wrong statement. `known`: what the register says instead. */
export type Quote = { answerId: string; platform: Platform; text: string; isCut: boolean; verdict: "stale" | "invented" | null; known: string | null };
export type Summary<T> = {
  said: { /** Answers that speak of the firm, of those where it is known. */ named: { hits: number; of: number }; recommended: { hits: number; of: number }; /** Null: no answer speaks of the firm, or none can be quoted word for word. */ quote: Quote | null };
  stops: Bottleneck;
  /** `lifts`: the stage it can lift, with the points of today. It promises no result. Null: the queue is empty. */
  first: { task: T; lifts: { stage: Stage; points: 0 | 1 | 2 } | null } | null;
};

const LONGEST = 300;
const cut = (text: string) => (text.length <= LONGEST ? { text, isCut: false } : { text: `${text.slice(0, LONGEST + 1).replace(/\s+\S*$/, "").slice(0, LONGEST)}…`, isCut: true });

/** A wrong statement about the firm first, then what an answer says of it: asked by name, then by what it sells. */
function quoteFrom(answers: AnswerNow[]): Quote | null {
  const wrong = answers.filter(({ outcome }) => outcome.standing === "ours").flatMap((one) => one.statements.flatMap(({ quote, verdict, priceOf, known }) => ((verdict === "stale" || verdict === "invented") && (!priceOf || priceOf === "firm") ? [{ one, quote, verdict, known: known?.value ?? null }] : [])));
  const told = (["brand", "buying"] as const).flatMap((basket) => (["ours", "unknown"] as const).flatMap((standing) => answers.flatMap((one) => (one.basket === basket && one.outcome.standing === standing && one.quote ? [{ one, quote: one.quote, verdict: null, known: null }] : []))));
  const found = [...wrong, ...told].find(({ one, quote }) => saidIn(one.text)(quote));
  return found ? { answerId: found.one.id, platform: found.one.platform, ...cut(found.quote), verdict: found.verdict, known: found.known } : null;
}

export function summaryOf<T extends Pick<Proposal, "stage">>({ answers, stages, first }: { answers: AnswerNow[]; stages: StagePoints[]; first: T | null }): Summary<T> {
  const plain = answers.filter(({ outcome }) => !["unread", "refused", "uncertain"].includes(outcome.standing));
  const lifted = stages.find(({ stage }) => stage === first?.stage);
  return {
    said: {
      named: { hits: plain.filter(({ outcome }) => outcome.standing === "ours" || outcome.standing === "unknown").length, of: plain.length },
      recommended: figure("answers_recommended", answers, "searched"),
      quote: quoteFrom(answers),
    },
    stops: bottleneckOf(stages),
    first: first && { task: first, lifts: lifted && lifted.points !== null && lifted.points !== 3 ? { stage: lifted.stage, points: lifted.points } : null },
  };
}
