import { and, asc, eq, gt, isNotNull, isNull, lte } from "drizzle-orm";
import { addDays, dayIn } from "@/lib/days";
import { pageKey } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { finding, followedPhrase, page, phrase, positionReading, providerCall, run, site } from "@/platform/db/schema";
import type { StepContext, StepDefinition } from "@/platform/runs/steps";
import { rivalsOf, WITHIN_DAYS } from "./history";
import { topicsToJoin } from "./topics";
import { RIVAL_CODE, type RivalDetails } from "./view";

/** Gives a followed phrase without a topic the one it shares a meaning with. */
export const joinTopics: StepDefinition = {
  key: "join_topics",
  needs: ["read_positions"],
  units: () => ["all"],
  async run(_, { siteId }) {
    const joined = await topicsToJoin(siteId);
    return async (tx) => {
      // Where a person chose one meanwhile, that one stays.
      for (const { phraseId, topicId } of joined) await tx.update(phrase).set({ topicId }).where(and(eq(phrase.id, phraseId), isNull(phrase.topicId)));
    };
  },
};

async function findRivals({ siteId, runId }: StepContext): Promise<(typeof finding.$inferInsert)[]> {
  const [[about], pages] = await Promise.all([
    db.select({ startedAt: run.createdAt, zone: site.timeZone, host: site.host }).from(run).innerJoin(site, eq(site.id, run.siteId)).where(eq(run.id, runId)),
    db.select({ id: page.id, address: page.address }).from(page).where(eq(page.siteId, siteId)),
  ]);
  if (!about) return [];
  const today = dayIn(about.startedAt, about.zone);
  const rows = await db
    .select({ id: followedPhrase.id, text: phrase.text, topicId: phrase.topicId, day: positionReading.day, url: positionReading.url, otherUrls: positionReading.otherUrls, call: { readAt: providerCall.readAt, parameters: providerCall.parameters, rawId: providerCall.rawResponseId } })
    .from(positionReading).innerJoin(followedPhrase, eq(followedPhrase.id, positionReading.followedId)).innerJoin(phrase, eq(phrase.id, followedPhrase.phraseId)).leftJoin(providerCall, eq(providerCall.id, positionReading.callId))
    .where(and(eq(positionReading.siteId, siteId), eq(positionReading.surface, "google"), isNull(followedPhrase.endedAt), isNotNull(positionReading.url), gt(positionReading.day, addDays(today, -WITHIN_DAYS)), lte(positionReading.day, today)))
    .orderBy(asc(positionReading.day));
  return [...Map.groupBy(rows, ({ id }) => id).values()].flatMap((days) => {
    const [{ id: followedId, text, topicId }] = days;
    const rivals = rivalsOf(days, today);
    // The newest answer that is still kept is the proof.
    const proof = days.findLast(({ call }) => call?.rawId && call.readAt && call.parameters)?.call;
    if (!rivals || !proof) return [];
    const key = pageKey(rivals.pages[0], about.host);
    return [{
      siteId, runId, stage: 2, strength: rivals.how === "returned" ? "medium" : "cheap", receiver: "input", code: RIVAL_CODE,
      pageId: pages.find(({ address }) => pageKey(address, about.host) === key)?.id,
      details: { ...rivals, followedId, phrase: text, topicId } satisfies RivalDetails,
      evidence: "confirmed", tool: "google_results", measuredAt: proof.readAt, parameters: proof.parameters, rawResponseId: proof.rawId,
    }];
  });
}

/** Two of our pages for one phrase: said anew by every run, so what no longer holds is gone. */
export const judgePositions: StepDefinition = {
  key: "judge_positions",
  needs: ["join_topics"],
  units: () => ["pages"],
  async run(_, context) {
    const found = await findRivals(context);
    return async (tx) => {
      await tx.delete(finding).where(and(eq(finding.siteId, context.siteId), eq(finding.code, RIVAL_CODE)));
      if (found.length) await tx.insert(finding).values(found);
    };
  },
};
