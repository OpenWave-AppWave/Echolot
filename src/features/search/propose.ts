import { and, eq, gt, isNull, max, sql } from "drizzle-orm";
import { z } from "zod";
import { addDays } from "@/lib/days";
import { holdsPerson, isQuestion, names, phraseOf, serviceOf } from "@/lib/phrases";
import { plain } from "@/lib/text";
import { db } from "@/platform/db/client";
import { isHeld } from "@/platform/db/google-schema";
import { demandOf, type PhraseOrigin } from "@/platform/db/question-kinds";
import { followedPhrase, googleSource, phrase, type Purpose, searchRow, site } from "@/platform/db/schema";
import { askNow, rowsOf } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";
import { placeOf } from "./place";

/** How many are shown to choose from: more than can be chosen, and still a list a person reads. */
const SHOWN = 300;
const LONGEST = 80;
const DAYS_SHOWN = 90;

const PHRASES = z.looseObject({ keyword_data: z.looseObject({ keyword: z.string() }) });
/** What people never type to find a firm: a search of one website, or an address. */
export const isOperator = (text: string) => /\b(?:site|inurl|intitle|cache|related):|https?:|www\./i.test(text);
const usable = (text: string) => text.length > 0 && text.length <= LONGEST;

/** What Google showed the website for in the last 90 days it has data of, with how often. */
async function shownFor(siteId: string): Promise<{ text: string; impressions: number }[]> {
  const [source] = await db.select().from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, "gsc")));
  // Until it is read anew, what is stored is of the property chosen before.
  if (!isHeld(source)) return [];
  const ofQueries = and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "query"), eq(searchRow.scope, "all"));
  const [{ last }] = await db.select({ last: max(searchRow.day) }).from(searchRow).where(ofQueries);
  if (!last) return [];
  return db
    .select({ text: sql<string>`${searchRow.keys}->>0`, impressions: sql<number>`sum(${searchRow.impressions})::int` })
    .from(searchRow).where(and(ofQueries, gt(searchRow.day, addDays(last, -DAYS_SHOWN))))
    .groupBy(sql`1`).orderBy(sql`2 desc`, sql`1`).limit(SHOWN);
}

/** Phrases for which the provider's database saw the website. The same question as the audit's, so one answer serves both for a week. */
async function rankedPhrases(siteId: string, host: string, place: { country: string; language: string; countryCode: number }) {
  try {
    const answer = await askNow({ endpoint: "site_phrases", params: { target: host.replace(/:\d+$/, ""), location_code: place.countryCode, language_code: place.language, limit: 100 }, rhythm: "monthly" }, { siteId });
    return rowsOf(answer, PHRASES).map(({ keyword_data: { keyword } }) => keyword);
  } catch (error) {
    // The other sources are enough to propose from; the screen says that this one is missing.
    if (error instanceof StepError) return null;
    throw error;
  }
}

/** Keeps every phrase that could be followed, with where it was taken from. One that is known already stays as it is. */
export async function collect(siteId: string): Promise<{ ok: true; ranked: boolean } | { ok: false; error: string }> {
  const [found] = await db.select().from(site).where(eq(site.id, siteId));
  if (!found) return { ok: false, error: "site_gone" };
  if (!found.confirmedAt) return { ok: false, error: "profile_not_confirmed" };
  let place;
  try {
    place = await placeOf(siteId);
  } catch (error) {
    if (error instanceof StepError) return { ok: false, error: "place_unknown" };
    throw error;
  }
  if (!place) return { ok: false, error: "place_unknown" };
  const { country, language } = place;
  const [shown, ranked] = await Promise.all([shownFor(siteId), rankedPhrases(siteId, found.host, place)]);
  const all: { text: string; origin: PhraseOrigin }[] = [
    ...ownPhrases(found).map((text) => ({ text, origin: "made" as const })),
    ...shown.filter(({ text }) => !isOperator(text) && !holdsPerson(text)).map(({ text }) => ({ text: phraseOf(text), origin: "search_console" as const })),
    ...(ranked ?? []).filter((text) => !isOperator(text)).map((text) => ({ text: phraseOf(text), origin: "ranked" as const })),
  ];
  const rows = [...new Map(all.toReversed().filter(({ text }) => usable(text)).map((one) => [one.text, one])).values()]
    .sort((a, b) => a.text.localeCompare(b.text))
    .map((one) => ({ ...one, siteId, country, language, service: serviceOf(one.text, found.services) }));
  if (rows.length) await db.insert(phrase).values(rows).onConflictDoNothing();
  return { ok: true, ranked: ranked !== null };
}

/** Each service by itself and with the city. */
const ownPhrases = ({ services, city }: { services: string[]; city: string | null }) => services.flatMap((service) => [service, ...(city ? [`${service} ${city}`] : [])]).map(phraseOf);

export type Candidate = { id: string; text: string; origin: PhraseOrigin; service: string | null; purpose: Purpose; /** Searches in a usual month. */ median: number | null; /** How often Google showed the website for it in 90 days. */ impressions: number | null };

/**
 * What can be followed, the best first: the services and their city, what Google shows the website for, what buyers type, what
 * the website ranks for, the rest. Without the firm's own name; one that differs from another by Polish letters only is the same.
 */
export async function candidates(siteId: string): Promise<Candidate[]> {
  const [found] = await db.select().from(site).where(eq(site.id, siteId));
  if (!found?.confirmedAt) return [];
  const [stored, followed, shown] = await Promise.all([
    db.select().from(phrase).where(and(eq(phrase.siteId, siteId), eq(phrase.country, found.country!), eq(phrase.language, found.language!))),
    db.select({ text: phrase.text }).from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt))),
    shownFor(siteId),
  ]);
  const own = new Set(ownPhrases(found));
  const brands = [found.brand!, ...found.brandVariants, found.host.replace(/:\d+$/, "")];
  const impressions = new Map<string, number>();
  for (const one of shown) impressions.set(phraseOf(one.text), (impressions.get(phraseOf(one.text)) ?? 0) + one.impressions);
  const rows = stored
    .filter(({ text, intent, service }) => usable(text) && intent !== "navigational" && !names(text, brands) && (!service || found.services.includes(service)))
    .map((one) => ({ ...one, median: one.readAt ? (demandOf(one.months)?.median ?? null) : null, impressions: impressions.get(one.text) ?? null }))
    // This app put them together, and nobody is known to type them.
    .filter(({ text, origin, median }) => origin !== "made" || own.has(text) || !!median);
  const tier = ({ text, origin, impressions, median, intent }: (typeof rows)[number]) =>
    own.has(text) ? 0 : impressions ? 1 : median && (intent === "commercial" || intent === "transactional") ? 2 : origin === "ranked" ? 3 : 4;
  const known = new Set(followed.map(({ text }) => plain(text)));
  return rows
    .sort((a, b) => tier(a) - tier(b) || (b.impressions ?? 0) - (a.impressions ?? 0) || (b.median ?? 0) - (a.median ?? 0) || a.text.localeCompare(b.text))
    .filter(({ text }) => !known.has(plain(text)) && known.add(plain(text)))
    .map(({ id, text, origin, service, intent, median, impressions }) => ({ id, text, origin, service, purpose: intent === "informational" || isQuestion(text, found.language!) ? "advice" : "offer", median, impressions }));
}

/** The part of them that is shown to choose from, and how many are left out. */
export const shortList = (all: Candidate[]) => ({ list: all.slice(0, SHOWN), more: Math.max(0, all.length - SHOWN) });
