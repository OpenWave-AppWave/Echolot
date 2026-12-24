import { evened } from "@/lib/text";
import type { Demand, Month, QuestionSource } from "@/platform/db/question-kinds";
import { languageOf } from "./words";

/** Signs the provider refuses in a phrase, and its limits. */
const phraseOf = (text: string) => evened(text).toLowerCase().replace(/[^\p{L}\p{N}\s.'&-]/gu, " ").replace(/\s+/g, " ").trim();
const fits = (phrase: string) => phrase.length > 0 && phrase.length <= 80 && phrase.split(" ").length <= 10;

/** What people type about each service: its name, with price words, opinions, "best" and the city. */
export function basePhrases(services: string[], language: string, city: string | null): { phrase: string; service: string }[] {
  const found = new Map<string, string>();
  for (const service of services)
    for (const text of [service, ...(city ? [`${service} ${city}`] : []), ...(languageOf(language)?.phrases(service) ?? [])]) {
      const phrase = phraseOf(text);
      if (fits(phrase) && !found.has(phrase)) found.set(phrase, service);
    }
  return [...found].map(([phrase, service]) => ({ phrase, service }));
}

const LEAST_MONTHS = 6;
const ODD = 5;
/** Demand is the median of the last 12 months, so that one odd month moves nothing. Null: fewer than 6 months are known. */
export function demandOf(months: Month[]): { median: number; months: number; odd: Month[] } | null {
  const last = [...months].sort((a, b) => b.year - a.year || b.month - a.month).slice(0, 12);
  if (last.length < LEAST_MONTHS) return null;
  const sorted = last.map(({ volume }) => volume).sort((a, b) => a - b);
  const middle = sorted.length / 2;
  const median = sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { median, months: last.length, odd: last.filter(({ volume }) => volume > ODD * median) };
}

/** What still says something about the firm as its profile is now: another service or city may have been in it before. */
export function current<T extends { text: string; service: string | null; origin: "suggested" | "idea" | "made" }>(phrases: T[], { services, language, city }: { services: string[]; language: string; city: string | null }): T[] {
  const base = new Set(basePhrases(services, language, city).map(({ phrase }) => phrase));
  return phrases.filter(({ text, service, origin }) => (!service || services.includes(service)) && (origin !== "made" || base.has(text)));
}

type Read = { text: string; country: string; months: Month[]; readAt: Date | null };
/** The demand of the phrase a question was made of. The firm's profile is no phrase: nobody typed it. */
export function demandFor({ source, sourceText }: { source: QuestionSource; sourceText: string }, phrases: Read[]): Demand | null {
  const from = source !== "profile" && phrases.find(({ text }) => text === sourceText.toLowerCase());
  const demand = from && demandOf(from.months);
  return demand && from.readAt ? { ...demand, phrase: from.text, country: from.country, at: from.readAt.toISOString() } : null;
}

const MOST_ASKED = 10;
type Known = { phrase: string; service: string | null; cpc: number | null; months: Month[] };
/** For which phrases people's questions are read: the 5 to 10 dearest, then those asked most, then the services themselves. */
export function phrasesToAsk(phrases: Known[], services: string[]): string[] {
  const byCpc = phrases.filter(({ cpc }) => cpc).sort((a, b) => b.cpc! - a.cpc!);
  const byDemand = phrases.filter(({ cpc, months }) => !cpc && (demandOf(months)?.median ?? 0) > 0).sort((a, b) => demandOf(b.months)!.median - demandOf(a.months)!.median);
  const chosen = [...new Set([...byCpc.map(({ phrase }) => phrase).slice(0, MOST_ASKED), ...byDemand.map(({ phrase }) => phrase)])].slice(0, MOST_ASKED);
  return chosen.length >= 5 ? chosen : [...new Set([...chosen, ...services.map(phraseOf).filter(fits)])].slice(0, MOST_ASKED);
}

/** Up to 5 main phrases for the year's trend: the one with most demand of each service first. */
export function mainPhrases(phrases: Known[]): string[] {
  const ranked = phrases.flatMap((one) => (demandOf(one.months)?.median ? [{ ...one, median: demandOf(one.months)!.median }] : [])).sort((a, b) => b.median - a.median);
  const firsts = [...new Map(ranked.toReversed().map((one) => [one.service, one])).values()].sort((a, b) => b.median - a.median);
  return [...new Set([...firsts, ...ranked].map(({ phrase }) => phrase))].slice(0, 5);
}
