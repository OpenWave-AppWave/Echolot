/**
 * Everything the model may be asked to do. A job decides which of the two models answers, how long its input may be (in
 * characters) and how much room the answer has together with the model's reasoning. The numbers are first guesses: the
 * feature that brings the prompt sets its line.
 */
export const JOBS = {
  /** The tiny question asked when the settings are saved. */
  check: { model: "reading", input: 100, maxTokens: 2000 },
  read_site: { model: "reading", input: 200_000, maxTokens: 16_000 },
  word_questions: { model: "reading", input: 100_000, maxTokens: 16_000 },
  sort_questions: { model: "reading", input: 60_000, maxTokens: 4000 },
  read_answer: { model: "reading", input: 60_000, maxTokens: 8000 },
  /** What a shortened register left open in one answer, against the whole register. */
  confirm_statement: { model: "reading", input: 200_000, maxTokens: 4000 },
  classify_source: { model: "reading", input: 100_000, maxTokens: 4000 },
  propose_card: { model: "reading", input: 200_000, maxTokens: 12_000 },
  find_answers: { model: "reading", input: 200_000, maxTokens: 12_000 },
  explain: { model: "reading", input: 60_000, maxTokens: 8000 },
  write_article: { model: "writing", input: 200_000, maxTokens: 24_000 },
  /** Every sentence of an article against the facts, the answers and the sources it may rest on. */
  check_article: { model: "reading", input: 200_000, maxTokens: 12_000 },
  read_reviews: { model: "reading", input: 60_000, maxTokens: 12_000 },
  draft_reply: { model: "writing", input: 20_000, maxTokens: 4000 },
} as const satisfies Record<string, { model: "reading" | "writing"; input: number; maxTokens: number }>;

export type Job = Exclude<keyof typeof JOBS, "check">;

/** An answer that did not fit is asked for once more with this many times the room. */
export const MORE_ROOM = 2;
/** What a model must be able to write and to hold, so that no job finds later that the chosen one is too small. */
export const LONGEST_ANSWER = Math.max(...Object.values(JOBS).map(({ maxTokens }) => maxTokens)) * MORE_ROOM;
export const LONGEST_QUESTION = 128_000;
