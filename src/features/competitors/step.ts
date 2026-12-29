import { and, asc, desc, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { ownOf } from "@/lib/own-address";
import { storable } from "@/lib/storable";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import type { ListingNow } from "@/platform/db/listing";
import { isWorking } from "@/platform/db/question-kinds";
import { type AcrossChanges, CHANGES, comparisonDue, type FirmChanges } from "@/platform/db/rivals";
import { fact, firm, followedPhrase, phrase, positionReading, run, site, siteLookalike, siteProbe, topic, topicAnswer } from "@/platform/db/schema";
import { endedZero } from "@/platform/runs/start-run";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { comparedParts, inPress, newPlaces, onWebsite, promoted, reviewsGrown } from "./changes";
import { consequenceOf, haveOf } from "./consequences";
import { ownPagesOf, placesOf, readingOf, type Reads } from "./read";
import { type Firm, type Found, hostsOf, type Reading, type Topic } from "./types";

/** What other features know. The worker joins them: this one reads no other. */
export type Deps = Reads & {
  /** Our listings as the newest measurement that began by `until` found them, the one we are compared by first. */
  listingNow: (siteId: string, until?: Date) => Promise<Pick<ListingNow, "at" | "listings"> | null>;
  /** `isBuilt`: whether the facts of our website were ever read. */
  registerOf: (siteId: string) => Promise<{ isBuilt: boolean }>;
};

export const firmsOf = (siteId: string): Promise<Firm[]> =>
  db.select({ id: firm.id, name: firm.name, host: firm.host, alsoHosts: firm.alsoHosts, listingId: firm.listingId, since: firm.since }).from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(asc(firm.since), asc(firm.name));

/** Our listing as our own measurement found it: the one we are compared by. */
export async function votesOf(siteId: string, listingNow: Deps["listingNow"], until?: Date) {
  const found = await listingNow(siteId, until);
  const own = found?.listings[0];
  return found && { at: found.at, votes: own ? { id: own.cid ?? own.placeId, reviews: own.votes, rating: own.rating, at: found.at } : null };
}

/** The questions of the working list with whether our website answers them, by this run or the last one that looked. */
async function topicsOf(siteId: string, runId: string): Promise<Topic[]> {
  const [topics, phrases, answers] = await Promise.all([
    db.select({ id: topic.id, question: topic.question, service: topic.service, scope: topic.scope }).from(topic).where(eq(topic.siteId, siteId)).orderBy(asc(topic.createdAt), asc(topic.id)),
    db.select({ topicId: phrase.topicId, text: phrase.text }).from(phrase).where(eq(phrase.siteId, siteId)),
    db.selectDistinctOn([topicAnswer.topicId], { topicId: topicAnswer.topicId, state: topicAnswer.state, pageId: topicAnswer.pageId }).from(topicAnswer).innerJoin(run, eq(run.id, topicAnswer.runId)).where(and(eq(run.siteId, siteId), or(eq(run.id, runId), isEnded()))).orderBy(topicAnswer.topicId, desc(run.createdAt)),
  ]);
  return topics.filter(({ scope }) => isWorking(scope)).map(({ id, question, service }) => {
    const answer = answers.find(({ topicId }) => topicId === id);
    return { id, question, service, phrases: phrases.flatMap((one) => (one.topicId === id ? [one.text] : [])), state: answer?.state ?? null, pageId: answer?.pageId ?? null };
  });
}

/** The runs a firm may be compared with, the newest first: the comparisons before this one, then point zero. */
async function earlierRuns(siteId: string, runId: string) {
  const [compared, zero] = await Promise.all([
    db.select({ id: siteProbe.runId, readBy: siteProbe.at }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "web"), eq(siteProbe.address, CHANGES), ne(siteProbe.runId, runId))).orderBy(desc(siteProbe.at)),
    endedZero(siteId),
  ]);
  const ids = [...compared.map(({ id }) => id), ...(zero ? [zero.id] : [])];
  const runs = ids.length ? await db.select({ id: run.id, at: run.createdAt, finishedAt: run.finishedAt }).from(run).where(inArray(run.id, ids)) : [];
  return ids.flatMap((id) => {
    const found = runs.find((one) => one.id === id);
    return found ? [{ id, at: found.at, /** By then all of it was read. */ readBy: compared.find((one) => one.id === id)?.readBy ?? found.finishedAt ?? found.at }] : [];
  });
}

/** Compares what the competitors publish with the last comparison, once in 28 days. Everything is stored at once or not at all, so a restart writes nothing twice. */
export const rivalChanges = (after: string[], deps: Deps): StepDefinition => ({
  key: "rival_changes",
  needs: after,
  async units({ siteId, runId }) {
    if (!(await comparisonDue(runId))) throw new StepError("skip", "comparison_not_due");
    if (!(await firmsOf(siteId)).length) throw new StepError("skip", "no_competitors");
    return ["changes"];
  },
  async run(_, { siteId, runId }) {
    const [[about], [own], firms, earlier, topics, lookalikes, facts, { isBuilt }] = await Promise.all([
      db.select().from(site).where(eq(site.id, siteId)),
      db.select({ at: run.createdAt }).from(run).where(eq(run.id, runId)),
      firmsOf(siteId),
      earlierRuns(siteId, runId),
      topicsOf(siteId, runId),
      db.select({ value: siteLookalike.value }).from(siteLookalike).where(eq(siteLookalike.siteId, siteId)),
      db.select({ type: fact.type, subject: fact.subject }).from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until), inArray(fact.type, ["price", "timeline"]))),
      deps.registerOf(siteId),
    ]);
    const base = earlier[0] ?? null;
    const dayOf = (at: Date) => dayIn(at, about.timeZone);
    const readings: { firm: Firm; from: (typeof earlier)[number] | null; then: Reading | null; now: Reading | null }[] = [];
    // One after another: the pages of one firm are enough to hold at once.
    for (const one of firms) {
      const now = await readingOf(runId, one.id, deps);
      let [from, then]: [(typeof earlier)[number] | null, Reading | null] = [null, null];
      for (const each of earlier) {
        then = await readingOf(each.id, one.id, deps);
        if (then) {
          from = each;
          break;
        }
      }
      readings.push({ firm: one, from, then, now });
    }
    const oldest = readings.flatMap(({ from }) => from?.at ?? []).sort((a, b) => a.getTime() - b.getTime())[0];
    const [paid, pages, places, placesThen, votes, votesThen] = await Promise.all([
      oldest ? db.select({ followedId: positionReading.followedId, day: positionReading.day, top: positionReading.top }).from(positionReading).innerJoin(followedPhrase, eq(followedPhrase.id, positionReading.followedId)).where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, "google"), isNull(positionReading.problem), isNull(followedPhrase.endedAt), gt(positionReading.day, addDays(dayOf(oldest), -28)))) : [],
      ownPagesOf(runId, deps.saidOn),
      placesOf(runId),
      base && placesOf(base.id),
      votesOf(siteId, deps.listingNow),
      base && votesOf(siteId, deps.listingNow, base.readBy),
    ]);
    // A place that has linked to somebody for years is not new because that firm joined the list.
    const isSameList = !!base && firms.every(({ since, host }) => !host || since <= base.at) && !(await db.$count(firm, and(eq(firm.siteId, siteId), gt(firm.until, base.at))));
    const have = haveOf(topics, pages, { isBuilt, facts: facts as Parameters<typeof haveOf>[2]["facts"] });
    const gone = (found: Found[]) => found.map((one) => consequenceOf(one, topics, have));
    const press = inPress(readings.map(({ firm: one, from, now }) => ({ firm: one, from: from?.at ?? null, news: now?.news?.list ?? null })), { city: about.city, services: about.services, hosts: [...ownOf(about).map(({ host }) => host), ...firms.flatMap(hostsOf)], lookalikes: lookalikes.map(({ value }) => value) });
    const grown = reviewsGrown(
      // An older reading of ours is not the one of this run.
      { then: votesThen?.votes ?? null, now: votes && votes.at >= own.at ? votes.votes : null },
      readings.flatMap(({ firm: { id }, from, then, now }) => (from && from.id === base?.id ? [{ firmId: id, then: then!.listing, now: now?.listing ?? null }] : [])),
    );
    const to = own.at.toISOString();
    const rows = readings.map(({ firm: one, from, then, now }) => ({
      firmId: one.id,
      facts: { from: from?.at.toISOString() ?? null, to, parts: from && then && now ? comparedParts(then, now) : [], changes: from && then && now ? gone([...onWebsite(one.id, then, now), ...promoted(one, then, now, paid, { from: dayOf(from.at), to: dayOf(own.at) }), ...press.one.filter(({ firmIds }) => firmIds[0] === one.id)]) : [] } satisfies FirmChanges,
    }));
    const across: AcrossChanges = {
      from: base?.at.toISOString() ?? null, to, have, reviews: grown.reviews, reviewsOf: grown.of,
      changes: [...gone([...press.many, ...(isSameList ? newPlaces(placesThen, places, firms.flatMap(({ id, host }) => (host ? [id] : []))) : [])]), ...(grown.change ? [{ ...grown.change, consequence: "listing" as const }] : [])],
    };
    const kept = (value: object) => JSON.parse(JSON.stringify(value), storable) as Record<string, unknown>;
    return async (tx) => {
      const at = new Date();
      await tx.insert(siteProbe).values([...rows.map(({ firmId, facts: found }) => ({ siteId, runId, kind: "firm" as const, address: `${CHANGES} ${firmId}`, firmId, facts: kept(found), at })), { siteId, runId, kind: "web" as const, address: CHANGES, facts: kept(across), at }]);
    };
  },
});
