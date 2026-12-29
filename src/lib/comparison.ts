import type { METRICS } from "./metrics";

// What a comparison of two measurements and a round are made of. Code computes all of it from what is stored; none of it is stored.

/** Whether a figure moved by more than chance. */
export type Side = "better" | "worse" | "same";
/** `of` 0: there is no data, which is not zero. */
export type Fraction = { hits: number; of: number };
/** One figure in two measurements. `noise`: how far apart its repetitions lay at point zero, as a share; null when that is not known. `side`: null when no word may be said, because the noise is not known or one of the two has no data. Positions in Google keep no noise: their word comes from their own history of days. */
export type Moved = { then: Fraction; now: Fraction; noise: number | null; side: Side | null; /** The list of competitors changed between the two, so each share stands beside firms of its own and neither is better. */ isOtherList?: true };
export type FigureMoved = Moved & { metric: keyof typeof METRICS; /** Answers that searched and those from memory are never added up. */ basis: "searched" | "memory" };

/** How far an answer went with the firm: it cites the website, names the firm, recommends it, puts it first. */
export const LEVELS = ["found", "mentioned", "recommended", "first"] as const;
export type Level = (typeof LEVELS)[number];

/** Why two measurements are not compared: another model or prompt read them, one was not read, or no pair is in both. */
export const NOT_COMPARED = ["reading_differs", "unread", "nothing_shared"] as const;
export type NotCompared = (typeof NOT_COMPARED)[number];

/** A statement about the firm that is wrong now and that the measurement before did not have. `key`: the same matter has the same key in every measurement. */
export type NewWrong = { key: string; answerId: string; platform: string; question: string; quote: string; value: string; /** What the register says. */ known: string | null; at: Date; /** The question on its platform of every answer that says it. */ pairs: string[] };

/**
 * Two measurements over the pairs of a question and a platform, with the same place and language, that both have. Each side
 * is read as its own run read it. The same run twice gives its own figures.
 */
export type Compared =
  | { state: NotCompared }
  | {
      state: "ok";
      /** Pairs that both have, of all pairs that either of them has. */
      pairs: { shared: number; of: number };
      /** Pairs of the earlier one that the later one did not answer or read: nobody knows what is said there now. */
      gone: string[];
      figures: FigureMoved[];
      levels: Record<Level, Moved>;
      /** `key`: of its wording. `topicId`: of the question of customers it belongs to. */
      questions: { key: string; question: string; topicId: string | null; figures: FigureMoved[] }[];
      /** Own pages that are cited now, as `pageOf` writes them. `better`: keys of the questions whose answers got better and cite this page now. */
      cited: { page: string; answers: number; better: string[] }[];
      wrong: NewWrong[];
      domains: { host: string; then: Fraction; now: Fraction }[];
      /** Mentions in the database outside the measurement. Null: not read then. */
      mentions: { name: string; then: number | null; now: number | null }[];
      /** Platforms that asked another model than before. */
      models: { platform: string; then: string; now: string }[];
    };
/** `base` is the earlier run, and the noise is always that of point zero. */
export type Compare = (siteId: string, base: string, run: string) => Promise<Compared>;

/** What rounds need from features that they may not import; the pages and the worker pass it in. */
export type RoundDeps = {
  compare: Compare;
  /** Core phrases in the first ten of Google: today against point zero, or at two moments. Null: nothing to compare. */
  phrases: (siteId: string, between?: { from: Date; to: Date }) => Promise<Moved | null>;
};

/** The figure a task should move. `question`: only of the answers to this one. */
export type TaskMove = { metric: keyof typeof METRICS; question: string | null; /** Null: no data. */ today: Fraction | null; /** The day of the check. Null: it depends on when the round ends, or nothing is measured by itself. */ checkAt: Date | null; isRepeated: boolean };

/** Why a verdict cannot be given. */
export const UNKNOWN_WHY = ["left", "still_there", "no_sign", ...NOT_COMPARED, "no_noise", "no_data", "not_cited", "other_changes", "off_site"] as const;
export type UnknownWhy = (typeof UNKNOWN_WHY)[number];
export type Verdict = { word: "helped" | "no_change" | "worse" | "too_early" } | { word: "unknown"; why: UnknownWhy };

export type RoundTask = {
  id: string;
  /** How it left the round. Null: it is still to be done. */
  closed: "done" | "dismissed" | "gone" | null;
  closedAt: Date | null;
  move: TaskMove | null;
  /** Its figure before the round and in the measurement that judges it. Null until then. */
  moved: Moved | null;
  /** Null: not judged yet, or dismissed, so that nothing was changed. */
  verdict: Verdict | null;
};

/** What was seen of the changed pages after they changed. Null: the source is not connected, or no answer came since, so it is not known. `seen` 0: not seen yet. */
export type Watched = {
  pages: number;
  /** Changes that the last look still found on the website. */
  kept: { seen: number; of: number; at: Date } | null;
  google: number | null;
  bing: number | null;
  bots: number | null;
  cited: number | null;
};

export type RoundView = {
  number: number;
  /** The number of the newest round of the site. */
  newest: number;
  openedAt: Date;
  closedAt: Date | null;
  state: "doing" | "waiting" | "judged";
  tasks: RoundTask[];
  /** When the measurement that judges it is due. Null while a task is open, and when nothing is measured by itself. */
  dueAt: Date | null;
  /** Day 14 came without a sign that the pages were read, so it waits until day 28. */
  isSecondWait: boolean;
  /** Why a round that waits has no result: the measurement is switched off, held with all paid work, under way, or stopped at its limit. Null: it waits for its day. */
  held: "off" | "paused" | "running" | "limit" | null;
  watched: Watched;
  /** The measurement that judged it, against point zero and against the one before; `previous` null when that is point zero. `before`: the measurement its tasks are held against. */
  result: { runId: string; at: Date; before: { at: Date; isZero: boolean; compared: Compared }; zero: Compared; previous: Compared | null } | null;
  /** The tasks the next round would take, at most three. Empty until this one is judged. */
  next: string[];
};

/** Why points are not compared although both are there: other questions were asked, another model read, or it was counted by other rules or from other sources. */
export type NotAlike = "questions" | "reading" | "other";
/** Points move in whole steps by fixed rules, so every difference is one. `differs`: why there is no word against point zero. */
export type Points = { now: number | null; zero: number | null; previous: number | null; sinceZero: Side | null; sincePrevious: Side | null; differs: NotAlike | null };
export const MILESTONES = ["named", "cited", "first_place", "facts_correct", "phrase_top3", "maps_top3", "ai_enquiry", "level", "all_levels"] as const;
export type Milestone = (typeof MILESTONES)[number];
export type LevelsView = {
  levels: (Points & { stage: 1 | 2 | 3 | 4 | 5; isWon: boolean; /** When a level that was won was found lost, and the codes of what is wrong. */ lost: { at: Date; why: string[] } | null; /** Codes of what an open one lacks, at most three. */ missing: string[] })[];
  score: Points & { best: { score: number; at: Date } | null };
  /** `isFromStart`: true before point zero already, so no success of the app. `href`: the proof. */
  milestones: { key: Milestone; at: Date; isFromStart: boolean; href: string }[];
};

/** One figure over all measurements, each over the pairs it shares with point zero. */
export type History = {
  metric: keyof typeof METRICS;
  /** `isApart`: the pairs it shares with point zero had another value there than all of them, so it has no place beside that line. `then`: their value at point zero. */
  points: { runId: string; at: Date; /** Null: not comparable. */ value: Fraction | null; then: Fraction | null; pairs: { shared: number; of: number } | null; isApart: boolean }[];
  zero: Fraction | null;
  noise: number | null;
  events: ({ at: Date } & ({ kind: "round"; number: number } | { kind: "change"; count: number } | { kind: "model"; platforms: string[] }))[];
};
