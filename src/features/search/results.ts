import { and, between, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { isOwn, ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { followedPhrase, phrase, PLACES_READ, positionReading, providerCall, run, site } from "@/platform/db/schema";
import { type Answer, readSerp, storedAnswer } from "@/platform/providers/dataforseo";
import { endedZero } from "@/platform/runs/start-run";
import { StepError } from "@/platform/runs/steps";
import { FIRST_TEN, VALUE_DAYS } from "./history";
import { firmsOn, topOf } from "./reading";
import type { Followed } from "./view";

type Google = Answer<"google_results">;

/** Null: the answer was dropped with age. */
export async function stored<K extends "google_results" | "google_maps" = "google_results">(callId: string | null): Promise<Answer<K> | null> {
  if (!callId) return null;
  try {
    return (await storedAnswer(callId)) as Answer<K>;
  } catch (error) {
    if (error instanceof StepError) return null;
    throw error;
  }
}

/**
 * Who stood in the results of readings from before that was kept: of the last four weeks and of the four after point zero, which
 * a comparison of competitors holds against each other. A row whose answer cannot be read says so, so that this ends.
 */
export async function fillTop(siteId: string, signal: AbortSignal) {
  const zero = await endedZero(siteId);
  const [about] = await db.select({ zone: site.timeZone, zeroAt: run.createdAt }).from(site).leftJoin(run, eq(run.id, zero?.id ?? sql`null`)).where(eq(site.id, siteId));
  if (!about) return;
  const zeroDay = about.zeroAt && dayIn(about.zeroAt, about.zone);
  const rows = await db
    .select({ followedId: positionReading.followedId, day: positionReading.day, callId: positionReading.callId })
    .from(positionReading)
    .where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, "google"), isNull(positionReading.problem), isNull(positionReading.top),
      or(gt(positionReading.day, addDays(dayIn(new Date(), about.zone), -VALUE_DAYS)), zeroDay ? between(positionReading.day, zeroDay, addDays(zeroDay, VALUE_DAYS)) : undefined)));
  for (const { followedId, day, callId } of rows) {
    signal.throwIfAborted();
    const answer = await stored(callId);
    await db.update(positionReading).set({ top: (answer && topOf(answer)) ?? { unread: true } }).where(and(eq(positionReading.followedId, followedId), eq(positionReading.surface, "google"), eq(positionReading.day, day)));
  }
}

/** Whether Google shows an AI Overview for the phrase, who saw it and when. Null: nobody knows. */
export type Overview = { isShown: boolean; by: "audit" | "daily"; at: Date } | null;
/** The daily reading does not wait for the overview, so it may show that there is one and never that there is none. */
export function overviewOf(audit: Google | null, daily: Google | null): Overview {
  const seen = (answer: Google | null, by: "audit" | "daily"): Overview => {
    const { state } = answer ? readSerp(answer).ai_overview : { state: "unknown" };
    return answer?.readAt && (state === "present" || (state === "none" && by === "audit")) ? { isShown: state === "present", by, at: answer.readAt } : null;
  };
  const [first, second] = [seen(audit, "audit"), seen(daily, "daily")];
  return first && second ? (second.at > first.at ? second : first) : (first ?? second);
}

/** What stood on the page of the last reading of a phrase. `above`: null when its answer is not kept any more. */
export async function resultsOf(siteId: string, { id, last }: Pick<Followed, "id" | "last">) {
  const [asked] = await db.select({ text: phrase.text, language: phrase.language, location: followedPhrase.locationCode, host: site.host, basePath: site.basePath, typedAddress: site.typedAddress }).from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).innerJoin(site, eq(site.id, followedPhrase.siteId)).where(and(eq(followedPhrase.id, id), eq(followedPhrase.siteId, siteId)));
  if (!asked) return null;
  const [withOverview] = await db
    .select({ id: providerCall.id })
    .from(providerCall)
    .where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "google_results"), inArray(providerCall.state, ["done", "partial"]), eq(providerCall.askedLocation, asked.location), eq(providerCall.askedLanguage, asked.language), eq(providerCall.askedDevice, "mobile"), sql`${providerCall.parameters}->>'keyword' = ${asked.text} and ${providerCall.parameters}->>'load_async_ai_overview' = 'true'`))
    .orderBy(desc(providerCall.readAt)).limit(1);
  const [daily, audit] = await Promise.all([stored(last?.callId ?? null), stored(withOverview?.id ?? null)]);
  const overview = overviewOf(audit, daily);
  if (!daily) return { above: null, pack: "unknown" as const, overview };
  const { organic, local_pack: pack } = readSerp(daily);
  const own = ownOf(asked);
  const until = last!.rank ?? FIRST_TEN + 1;
  return {
    above: organic.state === "present" ? organic.items.filter(({ rank_group: rank, url }) => rank < until && rank <= PLACES_READ && !isOwn(url, own) && /^https?:$/.test(URL.parse(url)?.protocol ?? "")).sort((a, b) => a.rank_group - b.rank_group).map(({ rank_group: rank, url }) => ({ rank, url })) : [],
    pack: last!.inPack ? ("ours" as const) : pack.state === "present" ? ("others" as const) : pack.state,
    overview,
  };
}

/** The firms above ours on the map of the last reading of a phrase, or the first ten, and the name of the listing counted as ours. Null: its answer is not kept any more. */
export async function aboveOnMap({ last }: Pick<Followed, "last">) {
  const answer = await stored<"google_maps">(last?.callId ?? null);
  if (!answer) return null;
  const { firms } = firmsOn(answer);
  return {
    above: firms.filter(({ rank_group: rank }) => rank < (last!.rank ?? FIRST_TEN + 1)).map(({ rank_group: rank, title, url }) => ({ rank, title: title || null, url })),
    ours: (last!.url && firms.find(({ url }) => url === last!.url)?.title) || null,
  };
}
