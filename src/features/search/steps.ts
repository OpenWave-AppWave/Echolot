import { and, eq, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { followedPhrase, phrase, PLACES_READ, positionReading, providerCall, run, site } from "@/platform/db/schema";
import { type Answer, type Question, queueStep } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { type Reading, readPosition } from "./reading";

type Asked = Question<"google_results">;

/** What is read: each phrase in its own place, on a phone, down to the 20th result. */
const paramsOf = (keyword: string, language: string, location: number): Asked["params"] => ({ keyword, location_code: location, language_code: language, device: "mobile", depth: PLACES_READ, load_async_ai_overview: false });

async function workOf({ siteId, runId }: StepContext) {
  const [found] = await db.select({ startedAt: run.createdAt, zone: site.timeZone, host: site.host, basePath: site.basePath, typedAddress: site.typedAddress }).from(run).innerJoin(site, eq(site.id, run.siteId)).where(eq(run.id, runId));
  if (!found) throw new StepError("final", "site_gone");
  // As they were when the run was started: one that is added or ended meanwhile changes nothing in it.
  const phrases = await db
    .select({ id: followedPhrase.id, text: phrase.text, language: phrase.language, location: followedPhrase.locationCode })
    .from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).innerJoin(run, eq(run.id, runId))
    .where(and(eq(followedPhrase.siteId, siteId), lte(followedPhrase.addedAt, run.createdAt), or(isNull(followedPhrase.endedAt), gt(followedPhrase.endedAt, run.createdAt))));
  if (!phrases.length) throw new StepError("skip", "no_phrases");
  const day = dayIn(found.startedAt, found.zone);
  // Another part of the app may have read the same page today with more in it. Asked in its words, its answer serves here too.
  const read = await db
    .select({ parameters: providerCall.parameters })
    .from(providerCall)
    .where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "google_results"), inArray(providerCall.state, ["done", "empty"]), gte(providerCall.readAt, localInstant(day, "00:00", found.zone)), lte(providerCall.settledAt, found.startedAt), sql`${providerCall.parameters}->>'depth' = ${String(PLACES_READ)}`))
    .orderBy(providerCall.settledAt, providerCall.id);
  const placeOf = (params: Record<string, unknown> | null) => JSON.stringify([params?.keyword, params?.location_code, params?.language_code, params?.device]);
  const lent = new Map(read.map(({ parameters }) => [placeOf(parameters), parameters as Asked["params"]]));
  const questions = Object.fromEntries(phrases.map(({ id, text, language, location }): [string, Asked] => {
    const params = paramsOf(text, language, location);
    return [id, { endpoint: "google_results", params: lent.get(placeOf(params)) ?? params, rhythm: "daily" }];
  }));
  return { day, own: ownOf(found), questions, /** The day of the run is over where the site is. */ isOver: () => dayIn(new Date(), found.zone) > day, dayOf: (at: Date) => dayIn(at, found.zone) };
}
type Work = Awaited<ReturnType<typeof workOf>>;
const held = new WeakMap<StepContext, Promise<Work>>();
/** The same for every unit of one look at the run. */
const work = (context: StepContext) => {
  if (!held.has(context)) held.set(context, workOf(context));
  return held.get(context)!;
};

const late: Reading = { rank: null, url: null, inPack: null, problem: "not_in_time", depth: null };
/** Nobody knows whether the first was taken, so a second one might be paid for the same thing. */
const ONCE = ["outcome_unknown"];
type Got = { reading: Reading; callId: string | null; /** It may be better asked once more. */ again: boolean };

/** One answer as a reading. What failed for this phrase alone is a gap; what stops all of them, or is still out, goes on as it is. */
async function got(ask: () => Promise<Answer<"google_results">>, { own, day, isOver, dayOf }: Work): Promise<Got> {
  try {
    const answer = await ask();
    const reading = answer.readAt && dayOf(answer.readAt) > day ? late : readPosition(answer, own);
    return { reading, callId: answer.callId, again: reading.problem === "partial" || reading.problem === "not_understood" };
  } catch (error) {
    if (error instanceof StepError && error.kind === "later" && isOver()) return { reading: late, callId: null, again: false };
    if (!(error instanceof StepError) || error.kind !== "unit") throw error;
    return { reading: { ...late, problem: error.code }, callId: null, again: !ONCE.includes(error.code) };
  }
}

const asking = queueStep<Asked>({
  key: "read_positions",
  questions: async (context) => (await work(context)).questions,
  async store(followedId, first, context, again) {
    const now = await work(context);
    const once = await got(first, now);
    const { reading, callId } = once.again && !now.isOver() ? await got(again, now) : once;
    const row = { followedId, surface: "google" as const, day: now.day, siteId: context.siteId, ...reading, callId };
    // A second run of the day fills a gap and never touches what was read.
    return async (tx) => void (await tx.insert(positionReading).values(row).onConflictDoUpdate({ target: [positionReading.followedId, positionReading.surface, positionReading.day], set: { ...reading, callId }, setWhere: sql`${positionReading.problem} is not null` }));
  },
});

/** One reading of every phrase for the day of the run. Nothing is ordered for a day that is over. */
const readPositions: StepDefinition = {
  ...asking,
  order: async (units, context) => ((await work(context)).isOver() ? undefined : asking.order!(units, context)),
};

export const POSITION_STEPS: StepDefinition[] = [readPositions];
