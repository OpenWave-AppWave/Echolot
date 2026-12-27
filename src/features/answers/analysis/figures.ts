import { METRICS } from "@/lib/metrics";
import { loose } from "@/lib/text";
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
  /** The competitors that it recommends, chosen and proven. */
  rivals: string[];
  /** Verdicts on facts about the firm, with those a person decided. */
  verdicts: { verdict: Verdict | null; decided: boolean }[];
  /** For every own page it cites under a title: whether the page has that title today. Null: it was not read in this run. */
  titles: (boolean | null)[];
};
export const FIGURES = ["brand_presence", "buying_presence", "answers_recommended", "answers_first", "share_of_voice", "own_cited", "facts_correct", "titles_fresh", "models_remember", "answers_vacant"] as const;
export type FigureName = (typeof FIGURES)[number];
/** Figures that exist on one side alone. */
export const ONLY: Partial<Record<FigureName, Side>> = { models_remember: "memory", own_cited: "searched", titles_fresh: "searched" };
/** Always a count and what it is counted from. `of` 0: there is no data, which is not zero. */
export type Fraction = { hits: number; of: number };

/** What one answer adds to a figure. */
export type Part<One extends Judged = Judged> = Fraction & { one: One };
const share = <One extends Judged>(rows: One[], hit: (one: Judged) => boolean): Part<One>[] => rows.map((one) => ({ one, hits: Number(hit(one)), of: 1 }));
const sum = (parts: Fraction[]): Fraction => parts.reduce((all, { hits, of }) => ({ hits: all.hits + hits, of: all.of + of }), { hits: 0, of: 0 });
const isRead = ({ outcome }: Judged) => outcome.standing !== "unread" && outcome.standing !== "refused";
/** Answers of which it is known whether they speak of the firm. A name nobody can place is neither a hit nor a miss. */
const isPlain = (one: Judged) => isRead(one) && one.outcome.standing !== "uncertain";
const isOurs = ({ outcome }: Judged) => outcome.standing === "ours";

/** Buying questions whose answers have to recommend a firm nobody chose before it counts as a competitor. */
const PROVEN_BY = 2;
/**
 * Firms that the answers themselves prove to be competitors. `isKnown`: names that are ours, a chosen competitor's or a portal's.
 * shortcut: a name written in two ways is two names, so a firm may stay unproven; needs names matched to firms.
 */
export function provenIn(answers: Judged[], isKnown: (name: string) => boolean): { id: string; name: string }[] {
  const named = answers.filter((one) => one.basket === "buying" && isRead(one)).flatMap(({ questionId, outcome }) => outcome.list.map((name) => ({ questionId, name })));
  return [...Map.groupBy(named, ({ name }) => loose(name))].flatMap(([id, of]) => (id && new Set(of.map(({ questionId }) => questionId)).size >= PROVEN_BY && !isKnown(of[0].name) ? [{ id, name: of[0].name }] : []));
}

/** The rows a figure is counted from: the answers that count, each with what it adds. The sum of them is the figure. */
export function partsOf<One extends Judged>(name: FigureName, answers: One[], side: Side): Part<One>[] {
  const rows = answers.filter(({ basis }) => sideOf(basis) === side);
  const buying = rows.filter((one) => one.basket === "buying" && isPlain(one));
  switch (name) {
    case "brand_presence":
      return share(rows.filter((one) => one.basket === "brand" && isPlain(one)), ({ outcome }) => outcome.described);
    case "buying_presence":
      return share(buying, isOurs);
    case "answers_recommended":
      return share(buying, ({ outcome }) => outcome.recommended);
    case "answers_first":
      return share(buying, ({ outcome }) => outcome.first);
    // Answers in which a firm is recommended, ours next to all of its competitors.
    case "share_of_voice":
      return buying.map((one) => ({ one, hits: Number(one.outcome.recommended), of: Number(one.outcome.recommended) + one.rivals.length }));
    case "own_cited":
      return share(rows.filter(({ outcome }) => outcome.standing !== "refused"), ({ outcome }) => outcome.cited);
    case "facts_correct":
      return rows.map((one) => {
        const about = one.verdicts.filter(({ verdict }) => verdict !== null && verdict !== "collision");
        return { one, hits: about.filter(({ verdict }) => verdict === "correct").length, of: about.length };
      });
    case "titles_fresh":
      return rows.map((one) => {
        const read = one.titles.filter((title) => title !== null);
        return { one, hits: read.filter(Boolean).length, of: read.length };
      });
    case "answers_vacant":
      return share(rows.filter((one) => one.basket === "buying" && isRead(one)), ({ outcome }) => !outcome.list.length);
    case "models_remember": {
      // Asked without a search on purpose; an app that chose not to search is not a model that was asked what it knows.
      const models = side === "searched" ? [] : [...Map.groupBy(answers.filter((one) => one.platform.endsWith("_memory") && one.basket === "brand" && isPlain(one)), ({ platform }) => platform).values()];
      return models.map((of) => ({ one: of.find(({ outcome }) => outcome.described) ?? of[0], hits: Number(of.some(({ outcome }) => outcome.described)), of: 1 }));
    }
  }
}
/** One figure for the answers that searched, or for those from memory. The two are never added up: they change at another pace. */
export const figure = (name: FigureName, answers: Judged[], side: Side): Fraction => sum(partsOf(name, answers, side));

/** What a place among the recommended needs before it is spoken of; below that it says more about chance than about the firm. */
export const RANK_NEEDS = { answers: 30, cited: 3, platforms: 2 } as const;
export function rankBasis(parts: Part[]) {
  const basis = { answers: parts.length, cited: parts.filter(({ one }) => one.outcome.cited).length, platforms: new Set(parts.map(({ one }) => one.platform)).size };
  return { ...basis, isEnough: basis.answers >= RANK_NEEDS.answers && basis.cited >= RANK_NEEDS.cited && basis.platforms >= RANK_NEEDS.platforms };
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
  return [...Map.groupBy(buying, ({ questionId }) => questionId)].map(([questionId, of]) => ({ questionId, position: of[0].position, ...sum(share(of, ({ outcome }) => !outcome.list.length)) })).filter(({ hits }) => hits).sort((a, b) => b.hits / b.of - a.hits / a.of || b.of - a.of || a.position - b.position);
}
