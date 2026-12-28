import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { pageOf } from "@/lib/own-address";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { WORKING_SCOPES } from "@/platform/db/question-kinds";
import { followedPhrase, phrase, providerCall, topic } from "@/platform/db/schema";
import { readSerp } from "@/platform/providers/dataforseo";
import { SHARED } from "./grouping";
import { FIRST_TEN } from "./history";
import { stored } from "./results";

// Which question of customers a followed phrase belongs to. The app joins one only to a topic that exists, by what the two
// share, and only when it has none; a person can move it. No topic is opened here, and only a working one is joined.
const WORKING = inArray(topic.scope, [...WORKING_SCOPES]);

/** Older results may not be what Google answers now. */
export const RECENT_DAYS = 30;
/** Google numbers countries below this and the places inside them above it. */
const COUNTRIES_BELOW = 3000;
/** Whether a stored reading still says where a website of this place stands. `locationCode` null: it serves the whole country. */
export const isRecentIn = ({ locationCode, language }: { locationCode: number | null; language: string }) =>
  and(gt(providerCall.readAt, sql`now() - make_interval(days => ${RECENT_DAYS})`), locationCode === null ? lt(providerCall.askedLocation, COUNTRIES_BELOW) : eq(providerCall.askedLocation, locationCode), eq(providerCall.askedLanguage, language))!;

type Asked = { text: string; location: number; language: string };
const keyOf = ({ text, location, language }: Asked) => `${location} ${language} ${text}`;
/** The newest stored results of each of these phrases, in every place it was asked for in the last weeks. */
async function newestResults(siteId: string, texts: string[]) {
  const keyword = sql<string>`${providerCall.parameters}->>'keyword'`;
  const calls = await db
    .selectDistinctOn([keyword, providerCall.askedLocation, providerCall.askedLanguage], { id: providerCall.id, text: keyword, location: providerCall.askedLocation, language: providerCall.askedLanguage })
    .from(providerCall)
    .where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "google_results"), eq(providerCall.state, "done"), eq(providerCall.askedDevice, "mobile"), gt(providerCall.readAt, sql`now() - make_interval(days => ${RECENT_DAYS})`), inArray(keyword, texts)))
    .orderBy(keyword, providerCall.askedLocation, providerCall.askedLanguage, desc(providerCall.readAt));
  return new Map(calls.flatMap(({ id, text, location, language }) => (location && language ? [[keyOf({ text, location, language }), id] as const] : [])));
}

/** The addresses of the first ten in a stored answer. One that was dropped with age shares nothing. */
export async function firstTen(callId: string | null | undefined): Promise<Set<string>> {
  const answer = await stored(callId ?? null);
  if (!answer) return new Set();
  const { organic } = readSerp(answer);
  return new Set(organic.state === "present" ? organic.items.filter(({ rank_group: rank }) => rank <= FIRST_TEN).flatMap(({ url }) => pageOf(url) ?? []) : []);
}

/** The topic of each followed phrase that has none: of the phrases counted together with it, else of those Google answers alike. */
export async function topicsToJoin(siteId: string): Promise<{ phraseId: string; topicId: string }[]> {
  const place = { id: phrase.id, text: phrase.text, core: phrase.coreKeyword, country: phrase.country, language: phrase.language, topicId: phrase.topicId };
  const [without, known] = await Promise.all([
    db.select({ ...place, location: followedPhrase.locationCode }).from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).where(and(eq(followedPhrase.siteId, siteId), isNull(followedPhrase.endedAt), isNull(phrase.topicId))).orderBy(asc(phrase.text)),
    db.select(place).from(phrase).innerJoin(topic, eq(topic.id, phrase.topicId)).where(and(eq(phrase.siteId, siteId), WORKING)).orderBy(asc(phrase.text)),
  ]);
  if (!without.length || !known.length) return [];
  /** Read once, however many phrases are held against it. */
  const read = new Map<string, Promise<Set<string>>>();
  const newest = await newestResults(siteId, [...without, ...known].map(({ text }) => text));
  const results = (one: Asked) => read.get(keyOf(one)) ?? read.set(keyOf(one), firstTen(newest.get(keyOf(one)))).get(keyOf(one))!;
  const joined: { phraseId: string; topicId: string }[] = [];
  for (const one of without) {
    const near = known.filter(({ country, language }) => country === one.country && language === one.language);
    const together = near.find(({ text, core }) => (core ?? text) === (one.core ?? one.text));
    if (together) {
      joined.push({ phraseId: one.id, topicId: together.topicId! });
      continue;
    }
    const mine = await results(one);
    if (mine.size < SHARED) continue;
    let best = { shared: SHARED - 1, topicId: null as string | null };
    for (const other of near) {
      const shared = mine.intersection(await results({ ...other, location: one.location })).size;
      if (shared > best.shared) best = { shared, topicId: other.topicId };
    }
    if (best.topicId) joined.push({ phraseId: one.id, topicId: best.topicId });
  }
  return joined;
}

/** A person says which question a phrase belongs to; no later collection changes it. */
export async function attach(siteId: string, followedId: string, topicId: string): Promise<Result> {
  const chosen = db.select({ id: followedPhrase.phraseId }).from(followedPhrase).where(and(eq(followedPhrase.id, followedId), eq(followedPhrase.siteId, siteId)));
  const changed = await db.transaction(async (tx) => {
    // Held, so that the topic is not removed between the look and the change.
    const [found] = await tx.select({ id: topic.id }).from(topic).where(and(eq(topic.id, topicId), eq(topic.siteId, siteId), WORKING)).for("key share");
    return found ? tx.update(phrase).set({ topicId }).where(inArray(phrase.id, chosen)).returning({ id: phrase.id }) : [];
  });
  return changed.length ? { ok: true } : { ok: false, error: "phrases_changed" };
}

export const topicsOf = (siteId: string) => db.select({ id: topic.id, question: topic.question }).from(topic).where(and(eq(topic.siteId, siteId), WORKING)).orderBy(asc(topic.question));
