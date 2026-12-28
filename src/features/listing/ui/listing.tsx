import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { RankBars } from "@/components/rank-bars";
import { StatusLine } from "@/components/status-line";
import { withoutQueryValues } from "@/platform/db/client";
import { type ListingNow, LOW } from "@/platform/db/listing";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { asUnit, Conclusion, NumberLink, WhereFrom } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { RunProgress } from "@/platform/shell/run-progress";
import { ShowMore } from "@/platform/shell/show-more";
import type { Field, Value } from "../compare";
import { listingView, type Shown, type View } from "../view";
import { CopyText, ReadListing } from "./controls";

const FIGURES = ["listing_rating", "listing_reviews", "reviews_answered"] as const;
export type ListingFigure = (typeof FIGURES)[number];
export const LISTING_FIGURES = FIGURES;
const PER_PAGE = 5;
const MOST_TOPICS = 8;
const PANEL = "https://business.google.com/";
const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

const words = async (view: View) => {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone: view.zone });
  const outward = (href: string, text: ReactNode) => <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={link}>{text}<span className="sr-only"> ({t("register.newTab")})</span></a>;
  return { t, format, day, outward };
};
type Words = Awaited<ReturnType<typeof words>>;

/** The sentence the page says first. */
function saidOf(view: View, { t }: Words) {
  if (!view.listings) return t("listing.notLooked");
  if (!view.profile) return t("listing.notFound");
  if (!view.figures) return t(view.isRead ? "listing.reviewsNotRead" : "listing.notRead");
  if (!view.figures.now.of) return t("listing.noReviews");
  if (view.alert) return t("listing.lowWait", { count: view.alert });
  if (view.waiting.length) return t("listing.wait", { count: view.waiting.length });
  const { of } = view.figures.now;
  // Older ones were not read, so the sentence says of how many it speaks.
  return view.profile.votes !== null && view.profile.votes <= of ? t("listing.allAnswered") : t("listing.newestAnswered", { count: of });
}

/** What a field of a listing says, in words. Null: it was not read. */
function valueText(value: Value, { t, format }: Words) {
  if (value === null) return null;
  if (typeof value === "boolean") return t(value ? "listing.filled" : "listing.empty");
  if (typeof value === "number") return format.number(value);
  return value.length ? value.join(", ") : t("listing.empty");
}
const isOpen = ({ state }: Field) => state === "different" || state === "missing";

/** A field that differs or is empty: both sides, and how many of the leaders have it. */
function OpenField({ field, words: w }: { field: Field; words: Words }) {
  const { t } = w;
  const known = field.leaders.filter((one) => one !== null);
  const filled = known.filter((one) => (Array.isArray(one) ? one.length > 0 : !!one)).length;
  return (
    <li className="grid gap-1 border-t border-border py-3 text-sm" data-testid={`field-${field.key}`}>
      <span className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-medium">{t(`listing.fields.${field.key}`)}</span>
        <span className="text-xs text-text-secondary">{t(`listing.states.${field.state}`)}</span>
      </span>
      {field.lacks.length ? <span>{t("listing.lacks", { names: field.lacks.join(", ") })}</span> : field.state === "different" && (
        <span className="[overflow-wrap:anywhere]">{t("listing.sides", { listing: valueText(field.value, w)! })}{field.register.length > 0 && <span className="block">{t("listing.register", { value: field.register.join(", ") })}</span>}</span>
      )}
      {field.state === "missing" && known.length > 0 && <span className="text-xs text-muted-foreground">{t("listing.leadersHave", { count: filled, of: known.length })}</span>}
    </li>
  );
}

const nameOf = (one: Shown, { t }: Words) => one.text ?? t("listing.noText");
const langOf = ({ text, language }: Shown) => (text && language ? language : undefined);

/** The reviews that wait, the newest first. */
function Waiting({ view, rows, href, words: w }: { view: View; rows: number; href: (more: Record<string, string>) => string; words: Words }) {
  const { t, day } = w;
  const shown = view.waiting.slice(0, rows);
  const next = view.waiting[rows];
  return (
    <Panel variant="plain" title={<span id="reviews-list" tabIndex={-1}>{t("listing.toAnswer", { count: view.waiting.length })}</span>} data-testid="reviews-waiting">
      {shown.length ? (
        <div className="grid gap-4">
          <ul>
            {shown.map((one) => (
              <li key={one.reviewId} className="grid gap-1 border-t border-border py-3 text-sm">
                <span className={one.rating <= LOW ? "text-xs text-destructive" : "text-xs text-text-secondary"}>{t("listing.starsOn", { count: one.rating, when: day(one.at) })}</span>
                <Link id={`read-review-${one.reviewId}`} href={href({ review: one.reviewId, rows: String(rows) })} scroll={false} lang={langOf(one)} className="line-clamp-2 underline underline-offset-4 [overflow-wrap:anywhere]">{nameOf(one, w)}</Link>
              </li>
            ))}
          </ul>
          <ShowMore href={href({ rows: String(rows + PER_PAGE) })} next={next && `read-review-${next.reviewId}`}>{t("listing.more", { count: Math.min(PER_PAGE, view.waiting.length - rows) })}</ShowMore>
        </div>
      ) : <p className="text-sm text-text-secondary">{t(view.figures ? "listing.nothingWaits" : "listing.notReadYet")}</p>}
    </Panel>
  );
}

function ReviewSheet({ one, back, words: { t, day, outward } }: { one: Shown; back: string; words: Words }) {
  return (
    <AddressSheet key={one.reviewId} id={`review-${one.reviewId}`} list="reviews-list" name={t("listing.review")} title={t("listing.stars", { count: one.rating })} about={day(one.at)} back={back}>
      {one.text ? <p lang={langOf(one)} className="whitespace-pre-line text-sm [overflow-wrap:anywhere]">{one.text}</p> : <p className="text-sm text-text-secondary">{t("listing.noText")}</p>}
      {one.ownerAnswer !== null ? (
        <Facts items={[{ key: "answer", label: t("listing.yourAnswer"), value: one.ownerAnswer, wide: true }]} />
      ) : (
        <>
          <CopyText id="reply" label={t("listing.reply")} help={t(one.isDrafted ? "listing.replyDrafted" : "listing.replyFixed")} text={one.reply!} copy={t("listing.copyReply")} />
          <p className="text-sm">{t("listing.pasteIt")} {outward(PANEL, t("listing.openPanel"))}</p>
        </>
      )}
    </AddressSheet>
  );
}

/** One of the three figures with what it was counted from. */
function Behind({ metric, view, back, href, words: w }: { metric: ListingFigure; view: View; back: string; href: (more: Record<string, string>) => string; words: Words }) {
  const { t, format, day } = w;
  const { profile, median, figures } = view;
  if (metric === "reviews_answered") {
    const [now, before] = [figures?.now, figures?.before];
    return (
      <FigureSheet metric={metric} back={back} of={now ? t("listing.ofNewest", { count: now.of }) : t("audit.noData")} value={now?.of ? t("audit.of", { count: now.hits, all: now.of }) : null} measured={now ? day(now.at) : null} reference={before?.of ? t("listing.before", { value: t("audit.of", { count: before.hits, all: before.of }), when: day(before.at) }) : undefined}>
        <Rows label={t("figure.rows")} isTitled={false} head={[t("listing.review"), t("listing.answeredOn")]} empty={t("audit.noData")}
          rows={[...view.waiting, ...view.answered].map((one) => ({ key: one.reviewId, cells: [<Link key="text" href={href({ review: one.reviewId })} scroll={false} lang={langOf(one)} className="line-clamp-2 underline underline-offset-4">{nameOf(one, w)}</Link>, one.answeredAt ? day(one.answeredAt) : one.ownerAnswer ? t("listing.answered") : t("listing.waits")] }))} />
      </FigureSheet>
    );
  }
  const isRating = metric === "listing_rating";
  const number = (value: number | null) => (value === null ? null : isRating ? format.number(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) : format.number(value));
  const middle = isRating ? median.rating : median.votes;
  return (
    <FigureSheet metric={metric} back={back} of={isRating ? (profile?.votes == null ? t("audit.noData") : t("figure.reviews", { count: profile.votes })) : t("listing.fromListing")} value={profile && number(isRating ? profile.rating : profile.votes)} measured={view.readAt && day(view.readAt)} reference={middle === null || !median.at ? undefined : t("listing.medianOf", { value: number(middle)!, count: isRating ? median.of.rating : median.of.votes, when: day(median.at) })}>
      <Rows label={t("figure.rows")} isTitled={false} head={[t("listing.readOn"), t(`metrics.${metric}.name`)]} empty={t("listing.notReadYet")} rows={view.history.map(({ at, rating, votes }) => ({ key: at.toISOString(), cells: [day(at), number(isRating ? rating : votes) ?? t("audit.noData")] }))} />
    </FigureSheet>
  );
}

/** The firm's listing on Google Maps and its reviews: what waits for an answer, what differs and what customers say. `audit`: what the newest measurement knows of it. */
export async function Listing({ siteId, audit, figure, review, rows = PER_PAGE }: { siteId: string; audit: ListingNow | null; figure?: ListingFigure; review?: string; rows?: number }) {
  const view = await withoutQueryValues(listingView(siteId, audit));
  if (!view) notFound();
  const w = await words(view);
  const { t, format, day, outward } = w;
  const { profile, figures, median } = view;
  const here = `/sites/${siteId}/listing`;
  const href = (more: Record<string, string>) => `${here}?${new URLSearchParams(more)}`;
  const back = rows > PER_PAGE ? href({ rows: String(rows) }) : here;
  const [open, whole] = [view.fields.filter(isOpen), view.fields.filter((one) => !isOpen(one))];
  const opened = review === undefined ? undefined : [...view.waiting, ...view.answered].find(({ reviewId }) => reviewId === review);
  const rating = (value: number) => format.number(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const large = (metric: ListingFigure, value: string | null, drawn?: ReactNode) => <NumberLink label={t(`metrics.${metric}.name`)} metric={metric} href={href({ figure: metric })} value={value ?? t("audit.noData")}>{value === null ? <span className="text-muted-foreground">—</span> : (drawn ?? value)}</NumberLink>;
  const [answered, before] = [figures?.now.of ? figures.now : null, figures?.before?.of ? figures.before : null];
  return (
    <div className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10" data-testid="listing">
      <div className="grid gap-5">
        <Conclusion>{saidOf(view, w)}</Conclusion>
        {profile && (
          <FigureRow primary className="grid-cols-2 @md/main:grid-cols-3">
            <Figure size="lg" label={t("metrics.listing_rating.name")} value={large("listing_rating", profile.rating === null ? null : rating(profile.rating))} note={median.rating === null ? t("listing.noMedian") : t("listing.median", { value: rating(median.rating) })} />
            <Figure size="lg" label={t("metrics.listing_reviews.name")} value={large("listing_reviews", profile.votes === null ? null : format.number(profile.votes))} note={median.votes === null ? t("listing.noMedian") : t("listing.median", { value: format.number(median.votes) })} />
            <Figure size="lg" label={t("metrics.reviews_answered.name")} value={large("reviews_answered", answered ? t("audit.of", { count: answered.hits, all: answered.of }) : null, answered && t.rich("overview.large.of", { hits: answered.hits, of: answered.of, unit: asUnit }))}
              note={before ? t("listing.before", { value: t("audit.of", { count: before.hits, all: before.of }), when: day(before.at) }) : t(answered ? "listing.firstReading" : "audit.noData")} />
          </FigureRow>
        )}
        {view.readAt && <p className="text-xs text-muted-foreground" data-testid="listing-fresh">{[t(view.isRead ? "listing.readAt" : "listing.seenAt", { when: day(view.readAt) }), figures && t("listing.reviewsAt", { when: day(figures.now.at) }), median.at && (median.votes !== null || median.rating !== null) && t("listing.medianAt", { when: day(median.at) }), figures?.now.newest && t("listing.newest", { when: day(new Date(figures.now.newest)) })].filter(Boolean).join(" ")}</p>}
        {view.failed && <StatusLine tone="error" items={[t(`listing.failed.${view.failed}`)]} />}
        {view.isUnread && <p className="max-w-[56ch] text-sm text-text-secondary">{t("listing.unread")}</p>}
        {view.isUnderWay && <RunProgress steps={view.steps} starting={t("listing.starting")} expect={t("listing.expect")} />}
        {!view.listings && <p className="text-sm"><Link href={`/sites/${siteId}`} className={link}>{t("listing.toOverview")}</Link></p>}
        {view.listings && !profile && <p className="max-w-[56ch] text-sm">{t("listing.notFoundHelp")} {outward(PANEL, t("listing.openPanel"))}</p>}
        {view.listings && view.listings.length > 1 && <p className="max-w-[56ch] text-sm" data-testid="listing-twice">{t("listing.several", { count: view.listings.length, names: view.listings.map(({ title, address }) => [title, address].filter(Boolean).join(", ")).join("; ") })}</p>}
        {profile && !view.isUnderWay && (!view.isRead || view.failed) && (
          <div className="grid justify-items-start gap-2">
            <ReadListing primary siteId={siteId} label={t(view.isRead ? "listing.readAgain" : "listing.read")} />
            <p className="max-w-[56ch] text-xs text-muted-foreground">{t("listing.paid")}</p>
          </div>
        )}
      </div>

      {view.isRead && <Waiting view={view} rows={rows} href={href} words={w} />}

      {profile && (
        <Panel variant="plain" title={t("listing.compare")} data-testid="listing-fields">
          {open.length ? <ul>{open.map((field) => <OpenField key={field.key} field={field} words={w} />)}</ul> : <p className="text-sm text-text-secondary">{t(view.fields.every(({ state }) => state === "same") ? "listing.allSame" : "listing.nothingFound")}</p>}
          <p className="pt-3 text-sm">{outward(PANEL, t("listing.openPanel"))} <Link href={`/sites/${siteId}/facts`} className={`${link} ml-4`}>{t("tasks.toFacts")}</Link></p>
        </Panel>
      )}

      {view.topics.length > 0 && (
        <Panel variant="plain" title={t("listing.topics")} data-testid="listing-topics">
          <p className="pb-3 text-xs text-muted-foreground">{t("listing.topicsFrom", { count: view.topicsFrom })}</p>
          <RankBars label={t("listing.topics")} emptyNote="" items={view.topics.slice(0, MOST_TOPICS).map(({ label, count }) => ({ key: label, name: label, count, text: t("audit.of", { count, all: view.topicsFrom }) }))} />
        </Panel>
      )}

      <div className="grid gap-3">
        {view.topics.length > 0 && (
          <Closed title={t("listing.quotes")}>
            {view.topics.map(({ label, quotes }) => (
              <section key={label} className="grid gap-1 text-sm">
                <h3 className="font-medium">{label}</h3>
                <ul className="grid gap-1">{quotes.map(({ quote, rating: stars }, i) => <li key={i} className="[overflow-wrap:anywhere]">{t("listing.quote", { quote })} <span className="text-xs text-muted-foreground">{t("listing.stars", { count: stars })}</span></li>)}</ul>
              </section>
            ))}
          </Closed>
        )}
        {view.unknown.length > 0 && (
          <Closed title={t("listing.unknown")} count={view.unknown.length}>
            <p className="max-w-[56ch] text-sm text-text-secondary">{t("listing.unknownHelp")}</p>
            <CopyText id="owner" rows={Math.min(14, view.unknown.length * 2 + 3)} label={t("listing.ownerMessage")} text={[t("listing.ownerAsk"), ...view.unknown.map(({ value, count, quote }) => t("listing.ownerLine", { value, count, quote }))].join("\n")} copy={t("listing.copyMessage")} />
          </Closed>
        )}
        {view.request && (
          <Closed title={t("listing.askForReviews")}>
            <CopyText id="request" rows={4} label={t("listing.requestLabel")} help={t("listing.requestHelp")} text={view.request} copy={t("listing.copyMessage")} language={view.language === "pl" ? "pl" : "en"} />
          </Closed>
        )}
        {profile && whole.length > 0 && (
          <Closed title={t("listing.others")}>
            <Rows label={t("listing.others")} isTitled={false} empty="" head={[t("listing.field"), t("listing.onListing"), ...(view.leaders.length ? [t("listing.leadersTitle")] : [])]}
              rows={whole.map((field) => ({ key: field.key, cells: [
                <span key="name">{t(`listing.fields.${field.key}`)}<span className="block text-xs text-muted-foreground">{t(`listing.states.${field.state}`)}{field.key === "hours" && field.register.length > 0 && ` · ${t("listing.register", { value: field.register.join(", ") })}`}</span></span>,
                <span key="value" className="whitespace-normal [overflow-wrap:anywhere]">{field.state === "area" ? "—" : (valueText(field.value, w) ?? t("audit.noData"))}</span>,
                ...(view.leaders.length ? [<span key="leaders" className="whitespace-normal">{field.leaders.map((one, i) => <span key={i} className="block">{valueText(one, w) ?? t("audit.noData")}</span>)}</span>] : []),
              ] }))}
              note={<p className="text-xs text-muted-foreground">{view.leaders.length ? t("listing.leaders", { names: view.leaders.join(", ") }) : t("listing.noLeaders")}</p>} />
          </Closed>
        )}
        <WhereFrom>
          <p>{t("listing.ranking")}</p>
          <p>{t("listing.privacy")}</p>
          <p>{t("listing.weekly")} {view.isPaused ? t("listing.paused") : view.nextAt && t("costs.rhythm.nextTime", { when: day(view.nextAt) })}</p>
          {view.isRead && !view.isUnderWay && !view.failed && <div><ReadListing siteId={siteId} label={t("listing.readAgain")} /></div>}
        </WhereFrom>
      </div>
      {opened && <ReviewSheet one={opened} back={back} words={w} />}
      {figure && !opened && profile && <Behind metric={figure} view={view} back={back} href={href} words={w} />}
    </div>
  );
}
