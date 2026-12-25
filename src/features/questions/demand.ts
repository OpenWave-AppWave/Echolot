import { phraseOf } from "@/lib/phrases";
import { type Demand, demandOf, type Month, type PhraseOrigin, type QuestionSource } from "@/platform/db/question-kinds";
import { languageOf } from "./words";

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

/**
 * What still says something about the firm as its profile is now: another service or city may have been in it before. A
 * phrase that only shows where the website stands counts once its demand was asked for.
 */
export function current<T extends { text: string; service: string | null; origin: PhraseOrigin; readAt?: Date | null }>(phrases: T[], { services, language, city }: { services: string[]; language: string; city: string | null }): T[] {
  const base = new Set(basePhrases(services, language, city).map(({ phrase }) => phrase));
  return phrases.filter(({ text, service, origin, readAt }) => (!service || services.includes(service)) && (readAt || (origin !== "search_console" && origin !== "ranked")) && (origin !== "made" || base.has(text)));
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
