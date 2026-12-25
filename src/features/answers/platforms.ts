import type { ANSWER_ORIGINS, Platform } from "@/platform/db/answer-kinds";
import type { runPlatform } from "@/platform/db/schema";
import type { Answer, Question, QueueQuestion } from "@/platform/providers/dataforseo";
import { LONGEST_OUTPUT, type Read, readAiMode, readApp, readModel, readOverview } from "./read";

export type Plan = Omit<typeof runPlatform.$inferSelect, "runId">;
type Asking = { origin: (typeof ANSWER_ORIGINS)[number]; memory?: true } & (
  | { how: "queue"; question: (text: string, plan: Plan, repeat: number) => QueueQuestion; read: (answer: Answer) => Read }
  | { how: "live"; question: (text: string, plan: Plan, repeat: number) => Question; read: (answer: Answer) => Read }
);

const place = ({ locationCode, language }: Plan) => ({ location_code: locationCode!, language_code: language });
const prompt = (text: string, { model }: Plan) => ({ user_prompt: text, model_name: model!, max_output_tokens: LONGEST_OUTPUT });
const fresh = (repeat: number) => ({ rhythm: "always_new", repeat }) as const;

/** How each platform is asked, and read. Asked without search, a model says what it remembers; Perplexity cannot do that. */
export const ASKING: Record<Platform, Asking> = {
  chatgpt: { origin: "app", how: "queue", question: (text, plan, n) => ({ endpoint: "chatgpt_answer", params: { keyword: text, ...place(plan), force_web_search: true }, ...fresh(n) }), read: readApp },
  gemini: { origin: "app", how: "queue", question: (text, plan, n) => ({ endpoint: "gemini_answer", params: { keyword: text, ...place(plan) }, ...fresh(n) }), read: readApp },
  claude: {
    origin: "model",
    // Its queue may take three days, and the first answers hold back all the others.
    how: "live",
    question: (text, plan, n) => ({ endpoint: "claude_model", params: { ...prompt(text, plan), web_search: true, force_web_search: true, web_search_country_iso_code: plan.country!, ...(plan.city && { web_search_city: plan.city }) }, ...fresh(n) }),
    read: readModel,
  },
  perplexity: { origin: "model", how: "live", question: (text, plan, n) => ({ endpoint: "perplexity_model", params: { ...prompt(text, plan), web_search_country_iso_code: plan.country! }, ...fresh(n) }), read: readModel },
  google_overview: { origin: "search", how: "queue", question: (text, plan, n) => ({ endpoint: "google_results", params: { keyword: text, ...place(plan), device: "mobile", depth: 10, load_async_ai_overview: true }, ...fresh(n) }), read: (answer) => readOverview(answer as Answer<"google_results">) },
  google_ai_mode: { origin: "search", how: "queue", question: (text, plan, n) => ({ endpoint: "google_ai_mode", params: { keyword: text, ...place(plan), device: "mobile" }, ...fresh(n) }), read: readAiMode },
  chatgpt_memory: { origin: "model", memory: true, how: "live", question: (text, plan, n) => ({ endpoint: "chatgpt_model", params: { ...prompt(text, plan), web_search: false }, ...fresh(n) }), read: readModel },
  gemini_memory: { origin: "model", memory: true, how: "live", question: (text, plan, n) => ({ endpoint: "gemini_model", params: { ...prompt(text, plan), web_search: false }, ...fresh(n) }), read: readModel },
  claude_memory: { origin: "model", memory: true, how: "live", question: (text, plan, n) => ({ endpoint: "claude_model", params: { ...prompt(text, plan), web_search: false }, ...fresh(n) }), read: readModel },
};
