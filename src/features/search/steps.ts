import { and, eq, gt, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { servesPlace } from "@/platform/db/listing";
import { followedPhrase, phrase, PLACES_READ, positionReading, providerCall, run, site, type SURFACES, type TopHosts } from "@/platform/db/schema";
import { type Answer, type Question, queueStep } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { joinTopics, judgePositions } from "./judge";
import { knownListing } from "./listing";
import { NO_LISTING, ON_MAPS, READ_MAPS } from "./place";
import { type Reading, readOnMap, readPosition, topOf } from "./reading";
import { fillTop } from "./results";

type Asked = Question<"google_results">;
type Pinned = Question<"google_maps">;

/** What is read: each phrase in its own place, on a phone, down to the 20th result. */
export const paramsOf = (keyword: string, language: string, location: number): Asked["params"] => ({ keyword, location_code: location, language_code: language, device: "mobile", depth: PLACES_READ, load_async_ai_overview: false });
/** More places than are shown, for the same price: advertisements may count among them. */
const ON_MAP = { device: "mobile", depth: 40, search_places: false } as const;

/** Something of this step, or of one phrase of it, is at the provider or back. The look for the listing does not count. */
const isOrdered = async (runStepId: string, unit?: string) => (await db.$count(providerCall, and(eq(providerCall.runStepId, runStepId), unit ? eq(providerCall.unit, unit) : ne(providerCall.unit, "listing"), ne(providerCall.state, "released")))) > 0;

/** The phrases that a run reads on one surface, and its day. */
async function toRead({ siteId, runId, runStepId }: StepContext, surface: (typeof SURFACES)[number]) {
  const [found] = await db.select({ startedAt: run.createdAt, site }).from(run).innerJoin(site, eq(site.id, run.siteId)).where(eq(run.id, runId));
  if (!found) throw new StepError("final", "site_gone");
  const { startedAt, site: firm } = found;
  // A run started before the readings were switched off orders nothing more; what it has ordered is still taken. One that a
  // member starts after that is their own wish.
  const isHeld = !!firm.autoPausedAt && startedAt <= firm.autoPausedAt;
  if (isHeld && !(await isOrdered(runStepId))) throw new StepError("skip", "readings_off");
  if (surface === "maps" && !servesPlace(firm)) throw new StepError("skip", "no_place");
  // As they were when the run was started: one that is added or ended meanwhile changes nothing in it.
  const phrases = await db
    .select({ id: followedPhrase.id, text: phrase.text, language: phrase.language, location: followedPhrase.locationCode })
    .from(followedPhrase).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).innerJoin(run, eq(run.id, runId))
    .where(and(eq(followedPhrase.siteId, siteId), surface === "maps" ? ON_MAPS : undefined, lte(followedPhrase.addedAt, run.createdAt), or(isNull(followedPhrase.endedAt), gt(followedPhrase.endedAt, run.createdAt))));
  const day = dayIn(startedAt, firm.timeZone);
  // What an earlier run of the day asked for is not asked again: a gap had its second try then. This run's own rows stay, so a restart finds the same list.
  const asked = await db.select({ id: positionReading.followedId }).from(positionReading).where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, surface), eq(positionReading.day, day), or(isNull(positionReading.runId), ne(positionReading.runId, runId))));
  if (!phrases.length) throw new StepError("skip", "no_phrases");
  const left = phrases.filter(({ id }) => !asked.some((one) => one.id === id));
  if (!left.length) throw new StepError("skip", "already_read");
  return { firm, startedAt, left, day, isHeld, /** The day of the run is over where the site is. */ isOver: () => dayIn(new Date(), firm.timeZone) > day, dayOf: (at: Date) => dayIn(at, firm.timeZone) };
}
/** With who else stood there; of a gap nobody asks. */
type Kept = Reading & { top?: TopHosts | null };
type Work<Q extends Question<"google_results" | "google_maps">> = Pick<Awaited<ReturnType<typeof toRead>>, "day" | "isHeld" | "isOver" | "dayOf"> & { questions: Record<string, Q>; read: (answer: Answer<Q["endpoint"]>) => Kept };

async function inResults(context: StepContext): Promise<Work<Asked>> {
  const { firm, startedAt, left, ...about } = await toRead(context, "google");
  // Another part of the app may have read the same page today with more in it. Asked in its words, its answer serves here too.
  const read = await db
    .select({ parameters: providerCall.parameters })
    .from(providerCall)
    .where(and(eq(providerCall.siteId, firm.id), eq(providerCall.endpoint, "google_results"), inArray(providerCall.state, ["done", "empty"]), gte(providerCall.readAt, localInstant(about.day, "00:00", firm.timeZone)), lte(providerCall.settledAt, startedAt), sql`${providerCall.parameters}->>'depth' = ${String(PLACES_READ)}`))
    .orderBy(providerCall.settledAt, providerCall.id);
  const placeOf = (params: Record<string, unknown> | null) => JSON.stringify([params?.keyword, params?.location_code, params?.language_code, params?.device]);
  const lent = new Map(read.map(({ parameters }) => [placeOf(parameters), parameters as Asked["params"]]));
  const questions = Object.fromEntries(left.map(({ id, text, language, location }): [string, Asked] => {
    const params = paramsOf(text, language, location);
    return [id, { endpoint: "google_results", params: lent.get(placeOf(params)) ?? params, rhythm: "daily" }];
  }));
  const own = ownOf(firm);
  return {
    ...about,
    questions,
    read(answer) {
      const reading = readPosition(answer, own);
      return { ...reading, top: reading.problem ? null : topOf(answer) };
    },
  };
}

async function onMap(context: StepContext): Promise<Work<Pinned>> {
  const { firm, left, day, isHeld, isOver, dayOf } = await toRead(context, "maps");
  const known = await knownListing(firm, { siteId: firm.id, runStepId: context.runStepId, unit: "listing", signal: context.signal });
  // Without anything to know the firm by, "not on the map" would be a guess.
  if (!known) throw new StepError("skip", NO_LISTING);
  const questions = Object.fromEntries(left.map(({ id, text, language, location }): [string, Pinned] => [id, { endpoint: "google_maps", params: { keyword: text, location_code: location, language_code: language, ...ON_MAP }, rhythm: "daily" }]));
  return { day, isHeld, isOver, dayOf, questions, read: (answer) => readOnMap(answer, known) };
}

const late: Reading = { rank: null, url: null, otherUrls: null, inPack: null, problem: "not_in_time", depth: null };
/** Nobody knows whether the first was taken, so a second one might be paid for the same thing. */
const ONCE = ["outcome_unknown"];
type Got = { reading: Kept; callId: string | null; /** It may be better asked once more. */ again: boolean };

/** One answer as a reading. What failed for this phrase alone is a gap; what stops all of them, or is still out, goes on as it is. */
async function got<Q extends Asked | Pinned>(ask: () => Promise<Answer<Q["endpoint"]>>, { read, day, isOver, dayOf }: Work<Q>): Promise<Got> {
  try {
    const answer = await ask();
    const reading = answer.readAt && dayOf(answer.readAt) > day ? late : read(answer);
    return { reading, callId: answer.callId, again: ["partial", "not_understood", "cut_short", "empty"].includes(reading.problem ?? "") };
  } catch (error) {
    if (error instanceof StepError && error.kind === "later" && isOver()) return { reading: late, callId: null, again: false };
    if (!(error instanceof StepError) || error.kind !== "unit") throw error;
    return { reading: { ...late, problem: error.code }, callId: null, again: !ONCE.includes(error.code) };
  }
}

/** One reading of every phrase for the day of the run. Nothing is ordered for a day that is over. */
function dailyReading<Q extends Asked | Pinned>(key: string, surface: (typeof SURFACES)[number], workOf: (context: StepContext) => Promise<Work<Q>>): StepDefinition {
  const held = new WeakMap<StepContext, Promise<Work<Q>>>();
  /** The same for every unit of one look at the run. */
  const work = (context: StepContext) => {
    // A failure is forgotten, so that the next try of the run asks again.
    if (!held.has(context)) held.set(context, workOf(context).catch((error: unknown) => (held.delete(context), Promise.reject(error))));
    return held.get(context)!;
  };
  const asking = queueStep<Q>({
    key,
    questions: async (context) => (await work(context)).questions,
    async store(followedId, first, context, again) {
      const now = await work(context);
      // Held and never ordered: there is nothing to take, and no reading is stored for the day.
      if (now.isHeld && !(await isOrdered(context.runStepId, followedId))) return async () => "unusable";
      const once = await got(first, now);
      // A map that ends early, or has no firm, is the same the second time: it is not paid for again.
      const isSame = surface === "maps" && ["cut_short", "empty"].includes(once.reading.problem ?? "");
      const { reading, callId } = once.again && !isSame && !now.isHeld && !now.isOver() ? await got(again, now) : once;
      const row = { followedId, surface, day: now.day, siteId: context.siteId, ...reading, callId, runId: context.runId };
      // One reading a day: what stands is never replaced.
      return async (tx) => void (await tx.insert(positionReading).values(row).onConflictDoNothing());
    },
  });
  return {
    ...asking,
    order: async (units, context) => {
      if (surface === "google") await fillTop(context.siteId, context.signal);
      const { isOver, isHeld } = await work(context);
      return isOver() || isHeld ? undefined : asking.order!(units, context);
    },
  };
}

export const POSITION_STEPS: StepDefinition[] = [dailyReading("read_positions", "google", inResults), dailyReading(READ_MAPS, "maps", onMap), joinTopics, judgePositions];
