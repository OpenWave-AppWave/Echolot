import { METRICS } from "@/lib/metrics";
import type { AnswerBasis, Platform, Verdict } from "@/platform/db/answer-kinds";
import { type Outcome, type Side, sideOf } from "./outcome";

/** One usable answer with what became of it. */
export type Judged = {
  questionId: string;
  position: number;
  basket: "brand" | "buying" | "informational";
  platform: Platform;
  repetition: number;
  basis: AnswerBasis;
  outcome: Outcome;
  /** The competitors of the site that it recommends. */
  rivals: string[];
  /** Verdicts on facts about the firm, with those a person decided. */
  verdicts: { verdict: Verdict | null; decided: boolean }[];
  /** For every own page it cites under a title: whether the page has that title today. Null: it was not read in this run. */
  titles: (boolean | null)[];
};
export const FIGURES = ["brand_presence", "buying_presence", "answers_recommended", "answers_first", "share_of_voice", "own_cited", "facts_correct", "titles_fresh", "models_remember", "answers_vacant"] as const;
export type FigureName = (typeof FIGURES)[number];
/** Always a count and what it is counted from. `of` 0: there is no data, which is not zero. */
export type Fraction = { hits: number; of: number };

const share = (rows: Judged[], hit: (one: Judged) => boolean): Fraction => ({ hits: rows.filter(hit).length, of: rows.length });
const isRead = ({ outcome }: Judged) => outcome.standing !== "unread" && outcome.standing !== "refused";
/** Answers of which it is known whether they speak of the firm. A name nobody can place is neither a hit nor a miss. */
const isPlain = (one: Judged) => isRead(one) && one.outcome.standing !== "uncertain";
const isOurs = ({ outcome }: Judged) => outcome.standing === "ours";

const COUNTED: Record<Exclude<FigureName, "models_remember">, (rows: Judged[]) => Fraction> = {
  brand_presence: (rows) => share(rows.filter((one) => one.basket === "brand" && isPlain(one)), ({ outcome }) => outcome.described),
  buying_presence: (rows) => share(rows.filter((one) => one.basket === "buying" && isPlain(one)), isOurs),
  answers_recommended: (rows) => share(rows.filter((one) => one.basket === "buying" && isPlain(one)), ({ outcome }) => outcome.recommended),
  answers_first: (rows) => share(rows.filter((one) => one.basket === "buying" && isPlain(one)), ({ outcome }) => outcome.first),
  // Answers in which a firm is recommended, ours next to all of its competitors.
  share_of_voice: (rows) => {
    const buying = rows.filter((one) => one.basket === "buying" && isPlain(one));
    const ours = buying.filter(({ outcome }) => outcome.recommended).length;
    return { hits: ours, of: ours + buying.reduce((sum, { rivals }) => sum + rivals.length, 0) };
  },
  own_cited: (rows) => share(rows.filter(({ outcome }) => outcome.standing !== "refused"), ({ outcome }) => outcome.cited),
  facts_correct: (rows) => {
    const about = rows.flatMap(({ verdicts }) => verdicts).filter(({ verdict }) => verdict !== null && verdict !== "collision");
    return { hits: about.filter(({ verdict }) => verdict === "correct").length, of: about.length };
  },
  titles_fresh: (rows) => {
    const read = rows.flatMap(({ titles }) => titles).filter((one) => one !== null);
    return { hits: read.filter(Boolean).length, of: read.length };
  },
  answers_vacant: (rows) => share(rows.filter((one) => one.basket === "buying" && isRead(one)), ({ outcome }) => !outcome.list.length),
};

/** One figure for the answers that searched, or for those from memory. The two are never added up: they change at another pace. */
export function figure(name: FigureName, answers: Judged[], side: Side): Fraction {
  if (name === "models_remember") {
    // Asked without a search on purpose; an app that chose not to search is not a model that was asked what it knows.
    const models = Map.groupBy(answers.filter((one) => one.platform.endsWith("_memory") && one.basket === "brand" && isPlain(one)), ({ platform }) => platform);
    return side === "searched" ? { hits: 0, of: 0 } : { hits: [...models.values()].filter((of) => of.some(({ outcome }) => outcome.described)).length, of: models.size };
  }
  return COUNTED[name](answers.filter(({ basis }) => sideOf(basis) === side));
}

/** Repetitions of a buying question from which its figures may be spoken of. */
const REPETITIONS = METRICS.answers_noise.minimum;
export const needsRepetitions = (name: FigureName) => "minimum" in METRICS[name];
/** Whether some buying question has all its repetitions on one platform, each of a kind that the figure counts. */
export const isRepeated = (name: FigureName, answers: Judged[]) => [...Map.groupBy(answers.filter((one) => one.basket === "buying" && (name === "answers_vacant" ? isRead(one) : isPlain(one))), ({ questionId, platform }) => `${questionId} ${platform}`).values()].some((of) => of.length >= REPETITIONS);

type Spread = { spread: number; answers: number[] };
/**
 * How far apart the repetitions lie: the highest share minus the lowest. Only pairs of question and platform that gave a
 * plain answer each time count, so that a missing answer does not look like a change. Null: it was not asked three times.
 */
export function noiseOf(name: FigureName, answers: Judged[], side: Side): Spread | null {
  const whole = [...Map.groupBy(answers.filter((one) => sideOf(one.basis) === side && isPlain(one)), ({ questionId, platform }) => `${questionId} ${platform}`).values()].filter((of) => new Set(of.map(({ repetition }) => repetition)).size === REPETITIONS).flat();
  const each = [1, 2, 3].map((repetition) => figure(name, whole.filter((one) => one.repetition === repetition), side));
  if (each.some(({ of }) => !of)) return null;
  const shares = each.map(({ hits, of }) => hits / of);
  return { spread: Math.max(...shares) - Math.min(...shares), answers: each.map(({ of }) => of) };
}

/** Questions by how often nobody is recommended: the first is the cheapest to win. */
export function vacancies(answers: Judged[]) {
  const buying = answers.filter((one) => one.basket === "buying" && isRead(one));
  return [...Map.groupBy(buying, ({ questionId }) => questionId)].map(([questionId, of]) => ({ questionId, position: of[0].position, ...share(of, ({ outcome }) => !outcome.list.length) })).filter(({ hits }) => hits).sort((a, b) => b.hits / b.of - a.hits / a.of || b.of - a.of || a.position - b.position);
}
