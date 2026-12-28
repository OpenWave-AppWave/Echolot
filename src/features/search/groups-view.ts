import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { addDays } from "@/lib/days";
import { isQuestion, phraseOf } from "@/lib/phrases";
import { db } from "@/platform/db/client";
import { demandOf, type Month, type PhraseOrigin, type SkipReason, WORKING_SCOPES } from "@/platform/db/question-kinds";
import { page, phrase, providerCall, type Purpose, run, runPlan, runStep, searchRow, site, task, topic, topicAnswer, UNDER_WAY, user } from "@/platform/db/schema";
import { LIMITS } from "./estimate";
import { decide, type Decision, inOrder, isSkipped, type Member, type Place } from "./grouping";
import type { Place as Range } from "./history";
import { consoleSince } from "./queries";
import { isRecentIn, RECENT_DAYS } from "./topics";
import { positionsOf } from "./view";

/** Of one phrase in 90 days: fewer impressions of a page than this say nothing about it. */
const FEWEST = 10;
/** A reason of a task that a member chose here. */
const CHOSEN = "phrase_group_";

export type PhraseRow = Member & {
  id: string; origin: PhraseOrigin; months: Month[]; median: number | null; /** Whether anybody asked how often it is searched for. */ isAsked: boolean; askedAt: Date | null; difficulty: number | null;
  /** Of a followed phrase with enough readings: the usual place. */ usual: Range | null; /** When the one reading was made. */ readAt: Date | null; followedId: string | null; impressions: number | null;
  isSkipped: boolean; /** The stored answer behind the one reading. */ callId: string | null; rawResponseId: string | null;
};
export const GROUP_STATES = ["open", "tasked", "followed", "skipped"] as const;
export type GroupState = (typeof GROUP_STATES)[number];
export type GroupRow = {
  /** The name of the group: its most searched phrase. */
  head: string; purpose: Purpose; phrases: PhraseRow[]; decision: Decision; state: GroupState;
  /** The largest member median, never a sum: one person types several of these phrases. */
  median: number | null; difficulty: number | null;
  best: PhraseRow | null; /** Phrases whose results were read whole. */ read: number;
  topic: { id: string; question: string } | null; taskId: string | null;
  skipped: { reason: SkipReason; by: string | null; at: Date } | null;
  /** What the decision rests on. */ source: { tool: "google_results" | "search_console" | "read_website"; at: Date; rawResponseId: string | null } | null;
};

const RANKS: Partial<Record<Range, number>> = { "1-3": 1, "4-10": 4, "11-20": 11 };
const rankOf = (place: Place) => (place && place !== "none" ? place.rank : Infinity);

/** The groups with what is known about each, those to decide first. Everything but the groups themselves is computed here from what is stored. */
export async function groupsOf(siteId: string): Promise<GroupRow[]> {
  // Only what is stored: a page never waits for the provider, nor falls with it.
  const [about] = await db.select({ country: site.country, language: site.language, locationCode: site.locationCode }).from(site).where(eq(site.id, siteId));
  if (!about?.country || !about.language) return [];
  const place = { ...about, country: about.country, language: about.language };
  const [rows, positions, since] = await Promise.all([
    db.select({ phrase, isRecent: sql<boolean>`coalesce(${isRecentIn(place)}, false)`, readAt: providerCall.readAt, rawResponseId: providerCall.rawResponseId, by: user.name, question: topic.question })
      .from(phrase).leftJoin(providerCall, eq(providerCall.id, phrase.resultsCallId)).leftJoin(user, eq(user.id, phrase.skippedBy))
      .leftJoin(topic, and(eq(topic.id, phrase.topicId), inArray(topic.scope, [...WORKING_SCOPES])))
      .where(and(eq(phrase.siteId, siteId), eq(phrase.country, place.country), eq(phrase.language, place.language), isNotNull(phrase.groupHead))),
    positionsOf(siteId, "google"),
    consoleSince(siteId),
  ]);
  if (!rows.length) return [];
  const topicIds = [...new Set(rows.flatMap(({ phrase: { topicId } }) => topicId ?? []))];
  const [shown, answers, tasks] = await Promise.all([
    since
      ? db.select({ url: sql<string>`${searchRow.keys}->>0`, query: sql<string>`${searchRow.keys}->>1`, impressions: sql<number>`sum(${searchRow.impressions})::int` }).from(searchRow)
          .where(and(eq(searchRow.siteId, siteId), eq(searchRow.grain, "page_query"), eq(searchRow.scope, "all"), gt(searchRow.day, since))).groupBy(sql`1`, sql`2`)
      : [],
    topicIds.length
      ? db.selectDistinctOn([topicAnswer.topicId], { topicId: topicAnswer.topicId, state: topicAnswer.state, address: page.address, host: site.host, at: run.createdAt }).from(topicAnswer)
          .innerJoin(run, eq(run.id, topicAnswer.runId)).innerJoin(site, eq(site.id, run.siteId)).leftJoin(page, eq(page.id, topicAnswer.pageId))
          .where(and(eq(run.siteId, siteId), inArray(topicAnswer.topicId, topicIds))).orderBy(topicAnswer.topicId, desc(run.createdAt))
      : [],
    db.select({ id: task.id, reasons: task.reasons }).from(task).where(and(eq(task.siteId, siteId), isNull(task.goneAt), sql`${task.state} <> 'dismissed'`)),
  ]);
  const followed = new Map(positions?.phrases.map((one) => [one.phraseId, one]));
  // Search Console tells apart forms that are one phrase here.
  const shownBy = Map.groupBy(shown, ({ query }) => phraseOf(query));
  const lastShown = since && new Date(`${addDays(since, 90)}T12:00:00Z`);
  const monthAgo = addDays(new Date().toISOString().slice(0, 10), -RECENT_DAYS);
  const audits = new Map(answers.map((one) => [one.topicId, one]));
  const chosen = tasks.flatMap(({ id, reasons }) => reasons.flatMap(({ code, details }) => (code.startsWith(CHOSEN) ? [[`${details.phrase}`, id] as const] : [])));

  const groups = [...Map.groupBy(rows, ({ phrase: { groupHead } }) => groupHead!)].map(([head, all]): GroupRow => {
    const phrases = all.map(({ phrase: one, isRecent: isFresh, readAt, rawResponseId }): PhraseRow => {
      const known = followed.get(one.id);
      const usual = known?.value ?? null;
      const url = known?.read.findLast((day) => day.url && day.day > monthAgo)?.url ?? null;
      const once: Place = isFresh ? (one.ownRank && one.ownUrl ? { rank: one.ownRank, url: one.ownUrl } : "none") : null;
      const sums = Map.groupBy(shownBy.get(one.text) ?? [], ({ url: address }) => address);
      const pages = [...sums].map(([address, each]) => ({ url: address, impressions: each.reduce((sum, { impressions }) => sum + impressions, 0) })).sort((a, b) => b.impressions - a.impressions || a.url.localeCompare(b.url));
      const impressions = pages.reduce((sum, each) => sum + each.impressions, 0);
      return {
        id: one.id, text: one.text, origin: one.origin, months: one.months, isAsked: !!one.readAt, askedAt: one.readAt, difficulty: one.difficulty,
        median: one.readAt ? (demandOf(one.months)?.median ?? null) : null,
        place: usual === null ? once : RANKS[usual] && url ? { rank: RANKS[usual], url } : usual === "past10" ? once : "none",
        usual, readAt: isFresh ? readAt : null, followedId: known?.id ?? null,
        shown: pages[0] && pages[0].impressions >= FEWEST ? pages[0] : null, impressions: impressions || null, isSkipped: !!one.skipReason, seen: url, callId: isFresh ? one.resultsCallId : null, rawResponseId: isFresh ? rawResponseId : null,
      };
    }).sort((a, b) => Number(b.text === head) - Number(a.text === head) || (b.median ?? -1) - (a.median ?? -1) || a.text.localeCompare(b.text));
    const [main] = phrases;
    const own = all.find(({ phrase: one }) => one.text === head)?.phrase;
    const asked = [own?.id, ...phrases.map(({ id }) => id)].flatMap((id) => all.find((one) => one.phrase.id === id && one.question !== null) ?? [])[0];
    const audit = asked && audits.get(asked.phrase.topicId!);
    const purpose: Purpose = own?.intent === "informational" || isQuestion(head, place.language) ? "advice" : "offer";
    const decision = decide({
      members: phrases, purpose, isShown: since === null ? null : phrases.some((one) => one.impressions || one.origin === "search_console"),
      audit: !audit ? null : audit.state === "no" || !audit.address ? { isAnswered: false } : { isAnswered: true, url: URL.parse(audit.address, `https://${audit.host}/`)?.href ?? audit.address },
    });
    const of = decision.kind === "improve" ? phrases.find(({ place: at, seen }) => (at && at !== "none" && at.url === decision.url) || seen === decision.url) : main;
    const day = of && !of.readAt ? followed.get(of.id)?.last?.day : null;
    const source: GroupRow["source"] = of && (of.readAt || day) ? { tool: "google_results", at: of.readAt ?? new Date(`${day}T12:00:00Z`), rawResponseId: of.rawResponseId }
      : lastShown && phrases.some(({ shown: most }) => most?.url === decision.url) ? { tool: "search_console", at: lastShown, rawResponseId: null }
        : audit?.address ? { tool: "read_website", at: audit.at, rawResponseId: null } : null;
    const taskId = chosen.find(([text]) => phrases.some((one) => one.text === text))?.[1] ?? null;
    const skippedOne = all.filter(({ phrase: one }) => one.skipReason).sort((a, b) => b.phrase.skippedAt!.getTime() - a.phrase.skippedAt!.getTime())[0];
    return {
      head, purpose, phrases, decision, source, taskId,
      state: isSkipped(phrases) ? "skipped" : taskId ? "tasked" : decision.kind === "follow" && main.followedId ? "followed" : "open",
      median: phrases.reduce<number | null>((most, one) => (one.median !== null && one.median > (most ?? -1) ? one.median : most), null),
      difficulty: main.difficulty, best: phrases.filter((one) => rankOf(one.place) < Infinity).sort((a, b) => rankOf(a.place) - rankOf(b.place))[0] ?? null,
      read: phrases.filter((one) => one.place !== null).length,
      topic: asked ? { id: asked.phrase.topicId!, question: asked.question! } : null,
      skipped: skippedOne ? { reason: skippedOne.phrase.skipReason!, by: skippedOne.by, at: skippedOne.phrase.skippedAt! } : null,
    };
  });
  // What nothing can be said about yet stands after what waits for a yes.
  const byState = Map.groupBy(inOrder(groups).toSorted((a, b) => Number(a.decision.kind === "unknown") - Number(b.decision.kind === "unknown")), ({ state }) => state);
  return GROUP_STATES.flatMap((state) => byState.get(state) ?? []);
}

export const groupNow = async (siteId: string, head: string) => (await groupsOf(siteId)).find((one) => one.head === head) ?? null;

/** What the page of new topics shows: the groups, how far the list is, and when the next one comes. */
export async function topicsView(siteId: string) {
  const [[about], groups, runs, [planned], since] = await Promise.all([
    db.select({ zone: site.timeZone, country: site.country, pausedAt: site.autoPausedAt, measureSince: site.measureSince }).from(site).where(eq(site.id, siteId)),
    groupsOf(siteId),
    db.select({ id: run.id, status: run.status, parameters: run.parameters, at: run.finishedAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "keywords"))).orderBy(desc(run.createdAt)).limit(10),
    db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "keywords"))),
    consoleSince(siteId),
  ]);
  if (!about) return null;
  const [last] = runs;
  const isUnderWay = !!last && (UNDER_WAY as readonly string[]).includes(last.status);
  const steps = last ? await db.select().from(runStep).where(eq(runStep.runId, last.id)).orderBy(asc(runStep.position)) : [];
  const parametersOf = (of?: (typeof runs)[number]) => (of?.parameters ?? {}) as { topic?: string; chosen?: string[] };
  const ended = runs.filter(({ status }) => status === "done" || status === "partial");
  const [list, typed] = [ended.find((one) => !parametersOf(one).topic), ended.find((one) => parametersOf(one).topic)];
  const parameters = parametersOf(list);
  return {
    zone: about.zone, country: about.country, groups, isUnderWay, steps: isUnderWay ? steps : [],
    /** The last run ended with nothing to show for it. */
    hasFailed: last?.status === "failed",
    /** Steps that could not read everything. */
    partly: isUnderWay ? [] : steps.filter(({ status, errorCode }) => status === "failed" || errorCode).map(({ key }) => key),
    /** The last topic that a member looked for alone. */
    typed: typed ? { topic: parametersOf(typed).topic!, at: typed.at } : null,
    /** More phrases were found than are read. */
    isCut: (parameters.chosen?.length ?? 0) >= LIMITS.results,
    /** When the last whole list was made. */
    listedAt: list?.at ?? null, hasConsole: since !== null,
    /** Null: nothing starts by itself. */
    nextAt: about.pausedAt || !about.measureSince ? null : (planned?.at ?? null), isRepeating: !about.pausedAt && !!about.measureSince,
  };
}
export type View = NonNullable<Awaited<ReturnType<typeof topicsView>>>;
