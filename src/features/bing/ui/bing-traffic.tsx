import { eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { DayBars } from "@/components/day-bars";
import { Panel } from "@/components/panel";
import { type BingCopies, bingCopies, type BingPage, bingFeedsOf, bingPagesOf, bingState, OFFER_KINDS } from "@/platform/db/bing-pages";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import { NumberLink, WhereFrom } from "@/platform/shell/calm";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { bingOf } from "../access";
import type { BingFigure } from "../metrics";
import { type BingTraffic as Data, bingTraffic, bingVisits, type Pair, PERIOD_WEEKS, type Sum, type Top } from "../view";
import { TitleForm } from "./title-form";

const link = "underline underline-offset-4";

async function wordsOf(timeZone: string) {
  const [t, format] = await Promise.all([getTranslations("bing"), getFormatter()]);
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return {
    t, format, day,
    at: (value: Date) => format.dateTime(value, { dateStyle: "medium", timeZone }),
    /** A sum of top lists is never the whole: "at least". */
    sum: (value: Sum) => (!value ? t("noData") : value.value ? t("atLeast", { count: value.value }) : t("noneInTop")),
    weeks: (value: Sum) => (value && value.weeks < PERIOD_WEEKS ? ` ${t("weeksOf", { count: value.weeks, of: PERIOD_WEEKS })}` : ""),
  };
}
type Words = Awaited<ReturnType<typeof wordsOf>>;

/** What Bing said of one page, with the day it said it. Never that the page is in the index: Bing does not say so. */
export function pageWords(one: BingPage, { t, at }: Pick<Words, "t" | "at">): string {
  const state = bingState(one);
  if (state === null) return t("noData");
  const said = one.lastCrawl ? t("page.visited", { when: at(one.lastCrawl), code: one.status === null ? t("noData") : String(one.status) }) : t(`page.${state as "unknown" | "unvisited"}`);
  return `${said} ${t("page.read", { when: at(one.readAt!) })}`;
}

/** What is known of the title Bing holds: only a person, or a visit from before the change, can say it. */
function titleWords({ state, said, reading, copied }: BingCopies[number], { t, at }: Words): string {
  if (state === "untold") return copied ? t("titles.lapsed", { when: at(copied.at) }) : t("titles.untold");
  if (reading) return t("titles.crawledBefore", { said: said! });
  return `${t(`titles.${state}`, { said: said! })} ${t("titles.copied", { name: copied!.by, when: at(copied!.at) })}`;
}

/** The part of Bing on the traffic page. Its weeks stand apart from the days of Google and are never added to them. */
export async function BingTraffic({ siteId, figure, help }: { siteId: string; figure?: BingFigure; /** The way to the tutorial, while Bing is not connected. */ help?: ReactNode }) {
  const [about] = await withoutQueryValues(db.select({ displayUrl: site.displayUrl, timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)));
  if (!about) return null;
  const [table, w, { source, state, readAt }, data, visits, pages, feeds, copies] = await Promise.all([getTranslations("overview.table"), wordsOf(about.timeZone), withoutQueryValues(bingOf(siteId)), withoutQueryValues(bingTraffic(siteId)), withoutQueryValues(bingVisits(siteId)), withoutQueryValues(bingPagesOf(siteId)), withoutQueryValues(bingFeedsOf(siteId)), withoutQueryValues(bingCopies(siteId, new Date()))]);
  const { t, format, day } = w;
  const back = `/sites/${siteId}/traffic?part=bing`;
  const connect = <Link href={`/sites/${siteId}/connect?open=bing#bing`} className={link}>{t(state === "needs_attention" ? "fix" : "toConnect")}</Link>;
  const hasPages = pages.some(({ readAt }) => readAt);
  const shown = (metric: BingFigure, label: string, value: string | null, note: string) => ({
    key: metric,
    cells: [
      <span key="name">{label}<span className="block text-xs text-muted-foreground empty:hidden">{note}</span></span>,
      <span key="value" className="block whitespace-normal"><NumberLink metric={metric} href={`/sites/${siteId}/traffic?figure=${metric}`} label={label} value={value ?? t("noData")} /></span>,
    ],
  });
  const weekly = (metric: BingFigure, pair: Pair) => shown(metric, t(`figures.${metric}`), pair.now && w.sum(pair.now), `${w.weeks(pair.now)} ${t("before", { value: w.sum(pair.before) })}${w.weeks(pair.before)}`.trim());
  const top = (label: string, first: string, rows: Top[]) => (
    <Rows isClosed label={label} empty={t("noRows")} head={[first, t("impressions"), t("clicks")]}
      rows={rows.map((row) => ({ key: row.key, cells: [row.key, <>{format.number(row.impressions)}<span className="block text-xs whitespace-normal text-muted-foreground @3xl/main:whitespace-nowrap">{t("before", { value: row.before === null ? t("noData") : format.number(row.before) })}</span></>, format.number(row.clicks)] }))} />
  );
  return (
    <Panel variant="plain" title={t("title")} data-testid="traffic-bing">
      <div className="grid grid-cols-1 min-w-0 gap-6">
        {state === "connected" ? (
          <p className="max-w-[56ch] text-sm text-text-secondary">{data ? t("fresh", { when: day(data.last), from: day(data.from) }) : source?.dataUntil ? t("noWeek") : readAt ? t("noQueries", { when: w.at(readAt) }) : t("notRead")}</p>
        ) : (
          <p className={`text-sm ${state === "needs_attention" ? "text-destructive" : "text-text-secondary"}`}>{t(state === "needs_attention" ? "lost" : data ? "gone" : "unknown")}{data && ` ${t("keptUntil", { when: day(data.last) })}`} {connect}</p>
        )}
        {state !== "connected" && help}
        {(data || visits) && (
          <Rows
            isTitled={false} label={t("title")} empty="" head={[table("figure"), table("now")]}
            rows={[
              ...(data ? [weekly("bing_impressions", data.impressions), weekly("bing_clicks", data.clicks), weekly("bing_price_impressions", data.price)] : []),
              ...(visits
                ? [
                    shown("bing_crawled", t("figures.bing_crawled"), format.number(visits.crawled), `${t("crawlErrors", { value: visits.errors === null ? t("noData") : format.number(visits.errors) })} ${t("period", { from: day(visits.from), to: day(visits.last), days: visits.days.length })}`),
                    shown("bing_known", t("figures.bing_known"), visits.known && format.number(visits.known.known!), visits.known ? t("knownOn", { when: day(visits.known.day) }) : ""),
                  ]
                : []),
            ]}
          />
        )}
        {data && (
          <>
            {/* Bing may give pages and no query: a chart of nothing would read as zero. */}
            {data.weeks.length > 0 && (
              <Explain isWide label={t("byWeek")}>
                <DayBars label={`${t("byWeek")}, ${day(data.weeks[0].day)} – ${day(data.last)}`} points={data.weeks.map((one) => ({ label: day(one.day), value: one.impressions }))} average={false} />
                {data.missing > 0 && <p className="text-xs text-muted-foreground">{t("missing", { count: data.missing })}</p>}
              </Explain>
            )}
            {top(t("queries"), t("query"), data.queries)}
            {top(t("pages"), t("pageColumn"), data.pages)}
          </>
        )}
        {(state === "connected" || hasPages) && (
          <section className="grid grid-cols-1 gap-3 text-sm" data-testid="bing-pages">
            <h3 className="font-medium">{t("page.title")}</h3>
            {state === "connected" && <Explain label={t("titles.how")}><p>{t("titles.about")}</p></Explain>}
            {!pages.length ? (
              <p className="text-text-secondary">{t("page.none")}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-5">
                {pages.map((one) => {
                  const copy = copies?.find(({ pageId }) => pageId === one.pageId);
                  const url = new URL(one.address, about.displayUrl).href;
                  const isOffer = (OFFER_KINDS as readonly (string | null | undefined)[]).includes(copy?.kind);
                  return (
                    <li key={one.pageId} className="grid gap-0.5 [overflow-wrap:anywhere]">
                      {url}
                      <span className={`text-xs ${["unknown", "refused"].includes(bingState(one) ?? "") ? "text-destructive" : "text-muted-foreground"}`}>{pageWords(one, w)}</span>
                      {copy && (isOffer || copy.state === "old") && <span aria-live="polite" className={`text-xs ${copy.state === "old" ? "text-destructive" : "text-muted-foreground"}`}>{titleWords(copy, w)}</span>}
                      {copy && isOffer && state === "connected" && copy.state !== "current" && <Explain label={t("titles.field")}><TitleForm siteId={siteId} pageId={one.pageId} url={url} /></Explain>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}
        {(state === "connected" || feeds.length > 0) && (
          <section className="grid grid-cols-1 gap-3 text-sm" data-testid="bing-sitemaps">
            <h3 className="font-medium">{t("sitemaps.title")}</h3>
            <p className="max-w-[56ch] text-text-secondary">{source?.feedsReadAt ? t(feeds.length ? "sitemaps.about" : "sitemaps.none", { when: w.at(source.feedsReadAt) }) : t("noData")}</p>
            {feeds.length > 0 && (
              <ul className="grid grid-cols-1 gap-3">
                {feeds.map((one) => (
                  <li key={one.url} className="grid gap-0.5 [overflow-wrap:anywhere]">
                    {one.url}
                    <span className="text-xs text-muted-foreground">
                      {t("sitemaps.said", { status: one.status ?? t("noData"), urls: one.urls === null ? t("noData") : format.number(one.urls), submitted: one.submitted ? w.at(one.submitted) : t("noData") })} {one.lastCrawl ? t("sitemaps.crawled", { when: w.at(one.lastCrawl) }) : t("sitemaps.notCrawled")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {(data || state === "connected" || hasPages) && (
          <WhereFrom>
            {data && <p>{t("topOnly")}</p>}
            {data && data.weeks.length > 0 && <p>{t("weekLabel")}</p>}
            {data && <p>{t("weekly")}</p>}
            {(state === "connected" || hasPages) && <p>{t("page.about")}</p>}
          </WhereFrom>
        )}
      </div>
      {figure && <Sheet {...{ figure, data, visits, siteUrl: source?.siteUrl ?? null, back, w }} />}
    </Panel>
  );
}

/** What a figure means and the stored weeks, queries or days behind it. */
function Sheet({ figure, data, visits, siteUrl, back, w }: { figure: BingFigure; data: Data | null; visits: Awaited<ReturnType<typeof bingVisits>>; siteUrl: string | null; back: string; w: Words }) {
  const { t, format, day } = w;
  const isVisits = figure === "bing_crawled" || figure === "bing_known";
  const pair = data && { bing_impressions: data.impressions, bing_clicks: data.clicks, bing_price_impressions: data.price, bing_crawled: null, bing_known: null }[figure];
  const value = isVisits ? (figure === "bing_crawled" ? visits?.crawled : visits?.known?.known) : undefined;
  const list = (first: string, rows: { key: string; value: number | null }[]): ReactNode => <Rows isTitled={false} label={t("sheet.rows")} empty={t("noRows")} head={[first, t("sheet.value")]} rows={rows.map((one) => ({ key: one.key, cells: [one.key, one.value === null ? t("noData") : format.number(one.value)] }))} />;
  const until = isVisits ? visits?.last : data?.last;
  return (
    <FigureSheet
      metric={figure} back={back} measured={until ? (isVisits ? day(until) : t("weekFrom", { when: day(until) })) : null}
      value={isVisits ? (value === null || value === undefined ? null : format.number(value)) : pair?.now ? `${w.sum(pair.now)}${w.weeks(pair.now)}` : null}
      of={siteUrl ? t("sheet.of", { site: siteUrl }) : t("noData")}
      reference={pair?.before ? `${t("before", { value: w.sum(pair.before) })}${w.weeks(pair.before)}` : undefined}
    >
      {isVisits
        ? list(t("sheet.day"), (visits?.days ?? []).map((one) => ({ key: day(one.day), value: figure === "bing_crawled" ? one.crawled : one.known })))
        : figure === "bing_price_impressions" ? list(t("query"), (data?.priced ?? []).map((one) => ({ key: one.key, value: one.impressions })))
        : list(t("sheet.week"), (data?.weeks ?? []).map((one) => ({ key: t("weekFrom", { when: day(one.day) }), value: figure === "bing_clicks" ? one.clicks : one.impressions })))}
    </FigureSheet>
  );
}

/** The line of Bing in the sheet of one page. */
export async function PageInBing({ siteId, isPage }: { siteId: string; isPage: (address: string) => boolean }) {
  const [about] = await withoutQueryValues(db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)));
  const [w, { state }, pages] = await Promise.all([wordsOf(about?.timeZone ?? "UTC"), withoutQueryValues(bingOf(siteId)), withoutQueryValues(bingPagesOf(siteId))]);
  const found = pages.find(({ address, readAt }) => readAt && isPage(address));
  return (
    <section className="grid gap-2 text-sm" data-testid="page-bing">
      <h3 className="font-medium">{w.t("title")}</h3>
      <p className="text-text-secondary">{found ? pageWords(found, w) : w.t(state === "connected" ? "noData" : "page.connect")}</p>
    </section>
  );
}
