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
  read_answer: { model: "reading", input: 60_000, maxTokens: 8000 },
  classify_source: { model: "reading", input: 20_000, maxTokens: 4000 },
  propose_card: { model: "reading", input: 200_000, maxTokens: 12_000 },
  explain: { model: "reading", input: 60_000, maxTokens: 8000 },
  write_article: { model: "writing", input: 200_000, maxTokens: 24_000 },
  draft_reply: { model: "writing", input: 20_000, maxTokens: 4000 },
} as const satisfies Record<string, { model: "reading" | "writing"; input: number; maxTokens: number }>;

export type Job = Exclude<keyof typeof JOBS, "check">;
