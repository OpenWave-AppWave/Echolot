import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { loose } from "@/lib/text";
import { db } from "@/platform/db/client";
import { heldReviews, type ListingNow, LOW, type Profile, profilesOf, type Review } from "@/platform/db/listing";
import { fact, run, runPlan, runStep, site, UNDER_WAY } from "@/platform/db/schema";
import { fieldsOf, isNamed } from "./compare";
import { fixedReply } from "./replies";
import { topicsOf } from "./topics";

const DAY = 86_400_000;
/** A low review this young that nobody answered is said before anything else. */
export const ALERT_DAYS = 30;
/** So many questions an owner still answers. */
const MOST_ASKED = 10;

export type Shown = Pick<Review, "reviewId" | "rating" | "at" | "text" | "language" | "ownerAnswer" | "answeredAt"> & { /** Of one that waits: the reply to correct and paste. */ reply: string | null; isDrafted: boolean };

/** What reviews say of the firm and the register does not hold, the most often said first. */
export function unknownOf(reviews: Pick<Review, "reviewId" | "read">[], known: string[]) {
  const said = reviews.flatMap(({ reviewId, read }) => (read?.named ?? []).map((one) => ({ ...one, reviewId }))).filter(({ value }) => !isNamed(value, known));
  return [...Map.groupBy(said, ({ value }) => loose(value)).values()]
    .map(([first, ...rest]) => ({ value: first.value, quote: first.quote, count: new Set([first, ...rest].map(({ reviewId }) => reviewId)).size }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** Where a customer writes a review. Null: the listing's own address is not known. */
const reviewLink = ({ placeId }: Pick<Profile, "placeId">) => (placeId ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}` : null);

/** What a firm may send after a service, in the language of its website. Everybody is asked, not only the satisfied: Google forbids to choose. */
const REQUEST = {
  pl: "Dzień dobry, dziękujemy, że skorzystali Państwo z naszych usług. Będziemy wdzięczni za kilka słów opinii w Google:",
  en: "Hello, thank you for choosing us. We would be grateful for a few words about it on Google:",
};
const requestOf = (link: string, language: string | null) => `${REQUEST[language === "pl" ? "pl" : "en"]}\n${link}`;

/** Everything the page of the listing shows. `audit`: what the newest measurement knows of the firm's listings; null when none looked. */
export async function listingView(siteId: string, audit: ListingNow | null, now = new Date()) {
  const [[about], facts, { own, reviews: readings, leaders }, reviews, runs, [planned]] = await Promise.all([
    db.select({ host: site.host, basePath: site.basePath, typedAddress: site.typedAddress, services: site.services, language: site.language, zone: site.timeZone, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId)),
    db.select({ type: fact.type, value: fact.value }).from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until))),
    profilesOf(siteId),
    heldReviews(siteId),
    db.select({ id: run.id, status: run.status }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "listing"))).orderBy(desc(run.createdAt)).limit(1),
    db.select({ at: runPlan.startsAt }).from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "listing"))),
  ]);
  if (!about) return null;
  const [last] = runs;
  const isUnderWay = !!last && (UNDER_WAY as readonly string[]).includes(last.status);
  const steps = last ? await db.select().from(runStep).where(eq(runStep.runId, last.id)).orderBy(asc(runStep.position)) : [];
  const [newest] = own;
  const [latest, earlier] = readings;
  const failed = isUnderWay ? undefined : (["read_profile", "read_reviews"] as const).find((key) => steps.some((step) => step.key === key && step.status === "failed"));
  // Until the listing itself is read, what the audit saw of it is shown, with its own date.
  const profile = newest?.profile ?? audit?.listings[0] ?? null;
  const of = (type: string) => [...new Set(facts.filter((one) => one.type === type).map(({ value }) => value))];
  const register = { phones: of("phone"), addresses: of("address"), hours: of("hours"), services: [...new Set([...about.services, ...of("service")])], own: ownOf(about) };
  const waiting = reviews.filter(({ ownerAnswer }) => !ownerAnswer);
  const shown = (one: Review): Shown => {
    const { reviewId, rating, at, text, language, ownerAnswer, answeredAt } = one;
    return { reviewId, rating, at, text, language, ownerAnswer, answeredAt, reply: ownerAnswer ? null : (one.draft ?? fixedReply(one, about.language)), isDrafted: one.draftBy === "model" };
  };
  const link = profile && reviewLink(profile);
  return {
    zone: about.zone, language: about.language, isPaused: !!about.pausedAt, nextAt: planned?.at ?? null,
    isUnderWay, steps: isUnderWay ? steps : [],
    /** What the newest reading could not read. */
    failed,
    /** A model did not read all of it: topics and drafts may be missing. */
    isUnread: !isUnderWay && !failed && last?.status === "partial",
    /** Null: no audit looked for a listing. */
    listings: audit && audit.listings.map(({ title, address }) => ({ title, address })),
    profile, readAt: newest?.at ?? (profile && audit ? audit.at : null), isRead: !!newest,
    fields: profile ? fieldsOf(profile, register, leaders.map((one) => one.profile)) : [],
    leaders: leaders.map(({ profile: { title } }) => title),
    median: { votes: audit?.median ?? null, rating: audit?.ratingMedian ?? null, of: audit?.counted ?? { votes: 0, rating: 0 }, at: audit?.at ?? null },
    /** What was counted at the two newest readings of the reviews. Null: they were not read. */
    figures: latest ? { now: latest, before: earlier ?? null } : null,
    alert: waiting.filter(({ rating, at }) => rating <= LOW && now.getTime() - at.getTime() < ALERT_DAYS * DAY).length,
    waiting: waiting.map(shown), answered: reviews.filter(({ ownerAnswer }) => ownerAnswer).map(shown),
    topics: topicsOf(reviews), /** Of so many reviews: those a model read. */ topicsFrom: reviews.filter(({ read }) => read).length, unknown: unknownOf(reviews, facts.map(({ value }) => value).concat(about.services)).slice(0, MOST_ASKED),
    link, request: link && requestOf(link, about.language),
    history: own.map(({ at, profile: { rating, votes } }) => ({ at, rating, votes })),
  };
}
export type View = NonNullable<Awaited<ReturnType<typeof listingView>>>;
