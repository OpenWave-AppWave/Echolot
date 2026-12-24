/** Where a question is asked, in the order screens show them. `_memory`: the same assistant's model with its search switched off. */
export const PLATFORMS = ["chatgpt", "gemini", "claude", "perplexity", "google_overview", "google_ai_mode", "chatgpt_memory", "gemini_memory", "claude_memory"] as const;
export type Platform = (typeof PLATFORMS)[number];
/** `not_asked`: the platform does not know the place or language. Another one is never put in its stead. */
export const PLATFORM_STATES = ["ready", "not_asked"] as const;
/** `app`: the app people use. `model`: the maker's model asked directly, which may answer differently. `search`: a block in Google. */
export const ANSWER_ORIGINS = ["app", "model", "search"] as const;
/** `valid`: an answer that may be judged. `none`: Google shows no answer to this question. `error`: broken, and never counted as anything else. */
export const ANSWER_STATES = ["valid", "none", "error"] as const;
export type AnswerState = (typeof ANSWER_STATES)[number];
/** `searched`: it names sources on the web. `unnamed`: it searched and names none, such as "I found nothing about this firm". `memory`: what the model remembers. */
export const ANSWER_BASES = ["searched", "unnamed", "memory"] as const;
export type AnswerBasis = (typeof ANSWER_BASES)[number];
export type LocalBusiness = { title: string; url: string | null; rating: number | null; votes: number | null };
