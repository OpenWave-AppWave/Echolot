import { and, eq, gt, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { storable } from "@/lib/storable";
import { heldReviews, OWN_PROFILE, type Profile, REVIEWS_READ, type ReviewsRead } from "@/platform/db/listing";
import { db } from "@/platform/db/client";
import { review, siteProbe } from "@/platform/db/schema";
import { type Answer, queueStep } from "@/platform/providers/dataforseo";
import { type StepDefinition, StepError } from "@/platform/runs/steps";
import { askedAbout, type ListingOf } from "./profile";

/** Reviews come in tens. The newest two hundred tell what customers say now; how many there are the listing says itself. */
const MOST = 200;
const UNKNOWN = 100;
export const depthFor = (votes: number | null) => (votes === null ? UNKNOWN : Math.min(MOST, Math.max(10, Math.ceil(votes / 10) * 10)));

const text = z.string().nullish();
const MOMENT = z.string().transform((said) => new Date(said.replace(" ", "T").replace(" ", ""))).refine((at) => !Number.isNaN(at.getTime()));
const REVIEW = z.looseObject({
  type: z.literal("google_reviews_search"), review_id: z.string().min(1).max(500), rating: z.looseObject({ value: z.number().min(1).max(5) }), timestamp: MOMENT,
  review_text: text, original_review_text: text, original_language: text, owner_answer: text, original_owner_answer: text, owner_timestamp: MOMENT.nullish().catch(null),
});
/** Google takes 4,096 signs. */
const LONGEST = 5000;
const cut = (value: string | null | undefined, most = LONGEST) => (value ? (storable("", value) as string).trim().slice(0, most).toWellFormed() || null : null);

/** The reviews of an answer. `isAll`: it holds every review Google counts. `isRead`: each of its items could be read. */
export function readReviews(answer: Answer<"google_reviews">) {
  const [first] = answer.state === "empty" ? [] : (answer.result as { reviews_count?: unknown; items?: { type?: unknown }[] | null }[]);
  const items = first?.items ?? [];
  const read = items.flatMap((one) => REVIEW.safeParse(one).data ?? []);
  if (items.length && !read.length) throw new StepError("unit", "not_understood");
  const reviews = [...new Map(read.map((one) => [one.review_id, one])).values()].map((one) => {
    const ownerAnswer = cut(one.original_owner_answer ?? one.owner_answer);
    return {
      reviewId: one.review_id, rating: Math.round(one.rating.value), at: one.timestamp, text: cut(one.original_review_text ?? one.review_text), language: cut(one.original_language, 20), ownerAnswer, answeredAt: ownerAnswer ? (one.owner_timestamp ?? null) : null,
    };
  });
  return { reviews, isRead: read.length === items.length, isAll: typeof first?.reviews_count === "number" && first.reviews_count <= items.length };
}

export const readReviewsStep = (listingOf: ListingOf): StepDefinition => ({
  ...queueStep({
    key: "read_reviews",
    async questions(context) {
      const { own, id, place } = await askedAbout(context, listingOf, context.signal);
      // How many there are the step before has just read.
      const [now] = await db.select({ facts: siteProbe.facts }).from(siteProbe).where(and(eq(siteProbe.runId, context.runId), eq(siteProbe.kind, "listing"), eq(siteProbe.address, OWN_PROFILE), isNull(siteProbe.problem)));
      const votes = (now?.facts as Profile | undefined)?.votes ?? own.votes;
      const [name, value] = id.split(":");
      return { own: { endpoint: "google_reviews" as const, params: { [name]: value, ...place, depth: depthFor(votes), sort_by: "newest" as const }, rhythm: "daily" as const } };
    },
    async store(_, take, { siteId, runId }) {
      const answer = await take();
      const [listing] = await db.select({ facts: siteProbe.facts }).from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.kind, "listing"), eq(siteProbe.address, OWN_PROFILE), isNull(siteProbe.problem)));
      const hasNone = (listing?.facts as Profile | undefined)?.votes === 0;
      const { reviews, isRead, isAll } = readReviews(answer);
      const readAt = answer.readAt ?? new Date();
      const isChanged = sql`(${review.text} is distinct from excluded.text or ${review.rating} <> excluded.rating)`;
      const kept = (column: "read" | "draft" | "draft_by") => sql`case when ${isChanged} then null else ${sql.identifier("review")}.${sql.identifier(column)} end`;
      /** Withdrawn by who wrote it, so its words go too. */
      const gone = { goneAt: readAt, text: null, ownerAnswer: null, answeredAt: null, read: null, draft: null, draftBy: null };
      const probe = { siteId, runId, kind: "listing" as const, address: REVIEWS_READ, rawResponseId: answer.rawResponseId, callId: answer.callId, at: readAt };
      return async (tx) => {
        if (!reviews.length) {
          // No review in the answer means that there is none only when the listing says so too.
          if (hasNone) await tx.update(review).set(gone).where(and(eq(review.siteId, siteId), isNull(review.goneAt)));
          return void (await tx.insert(siteProbe).values({ ...probe, ...(hasNone ? { facts: { hits: 0, of: 0, newest: null } satisfies ReviewsRead } : { problem: "no_results" }) }));
        }
        await tx.insert(review).values(reviews.map((one) => ({ ...one, siteId, rawResponseId: answer.rawResponseId, readAt }))).onConflictDoUpdate({
            target: [review.siteId, review.reviewId],
            set: {
              rating: sql`excluded.rating`, at: sql`excluded.at`, text: sql`excluded.text`, language: sql`excluded.language`, ownerAnswer: sql`excluded.owner_answer`, answeredAt: sql`excluded.answered_at`,
              rawResponseId: sql`excluded.raw_response_id`, readAt: sql`excluded.read_at`, goneAt: null, read: kept("read"), draft: kept("draft"), draftBy: kept("draft_by"),
            },
          });
        // Only an answer that is whole can say what is not there. Of older ones than it holds it says nothing.
        const oldest = new Date(Math.min(...reviews.map(({ at }) => at.getTime())));
        if (answer.state === "done" && isRead) await tx.update(review).set(gone).where(and(eq(review.siteId, siteId), isNull(review.goneAt), notInArray(review.reviewId, reviews.map(({ reviewId }) => reviewId)), isAll ? undefined : gt(review.at, oldest)));
        const held = await heldReviews(siteId, tx);
        await tx.insert(siteProbe).values({ ...probe, facts: { hits: held.filter(({ ownerAnswer }) => ownerAnswer).length, of: held.length, newest: held[0]?.at.toISOString() ?? null } satisfies ReviewsRead });
      };
    },
  }),
  needs: ["read_profile"],
});
