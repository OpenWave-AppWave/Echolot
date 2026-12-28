import { z } from "zod";
import type { Month } from "@/platform/db/question-kinds";
import type { Answer } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";

// What each answer about phrases holds. Text the provider sends is as foreign as that of a website.

const text = z.string().nullish();
const number = z.number().nullish();
function rowsOf<T>(answer: Answer, row: z.ZodType<T>): T[] {
  const items = answer.state === "empty" ? [] : ((answer.result[0] as { items?: unknown[] | null } | null)?.items ?? []);
  const rows = items.flatMap((one) => row.safeParse(one).data ?? []);
  // Rows that cannot be read are not "nothing found".
  if (items.length && !rows.length) throw new StepError("unit", "not_understood");
  return rows;
}

const PHRASE = z.looseObject({
  keyword: z.string().min(1).max(250),
  keyword_info: z.looseObject({ cpc: number, competition: number, monthly_searches: z.array(z.looseObject({ year: z.int(), month: z.int(), search_volume: number })).nullish() }).nullish(),
  keyword_properties: z.looseObject({ core_keyword: text, keyword_difficulty: number }).nullish(),
  search_intent_info: z.looseObject({ main_intent: text }).nullish(),
});
export type KnownPhrase = { text: string; coreKeyword: string | null; months: Month[]; cpc: number | null; competition: number | null; difficulty: number | null; intent: string | null };
/** Some answers hold the phrase beside something else about it. */
const WRAPPED = z.preprocess((one) => (one as { keyword_data?: unknown } | null)?.keyword_data ?? one, PHRASE);
export const readPhrases = (answer: Answer<"phrase_overview" | "phrase_ideas" | "phrase_related" | "phrase_matches" | "phrase_gap">): KnownPhrase[] =>
  rowsOf(answer, WRAPPED).map(({ keyword, keyword_info: info, keyword_properties: about, search_intent_info: intent }) => ({
    text: keyword.toLowerCase(),
    coreKeyword: about?.core_keyword?.toLowerCase() ?? null,
    months: (info?.monthly_searches ?? []).flatMap(({ year, month, search_volume: volume }) => (volume == null ? [] : [{ year, month, volume }])),
    cpc: info?.cpc ?? null,
    competition: info?.competition ?? null,
    difficulty: about?.keyword_difficulty == null ? null : Math.round(about.keyword_difficulty),
    intent: intent?.main_intent ?? null,
  }));

const SUGGESTION = z.looseObject({ suggestion: z.string().min(1) });
export const readSuggestions = (answer: Answer<"phrase_suggestions">) => rowsOf(answer, SUGGESTION).map(({ suggestion }) => suggestion);

const GRAPH = z.looseObject({ data: z.array(z.looseObject({ date_from: z.string(), date_to: z.string(), values: z.array(z.number().nullable()) })) });
/** How popular each phrase was in every part of the year, in the order they were asked. */
export const readTrend = (answer: Answer<"phrase_trend">, phrases: string[]) => {
  const parts = rowsOf(answer, GRAPH)[0]?.data ?? [];
  return phrases.map((phrase, i) => ({ phrase, trend: parts.map(({ date_from: from, date_to: to, values }) => ({ from, to, value: values[i] ?? null })) }));
};

const VOLUME = z.looseObject({ keyword: z.string(), ai_search_volume: number });
export const readAiVolume = (answer: Answer<"ai_volume">) => new Map(rowsOf(answer, VOLUME).map(({ keyword, ai_search_volume: volume }) => [keyword.toLowerCase(), volume ?? null]));
