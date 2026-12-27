import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { CopyField } from "@/components/copy-field";
import { DayBars } from "@/components/day-bars";
import { EmptyState } from "@/components/empty-state";
import { FigureRow } from "@/components/figure";
import { FormMessage } from "@/components/form-message";
import { Gauge } from "@/components/gauge";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { db, withoutQueryValues } from "@/platform/db/client";
import { indexState, inspectionsOf, isAlert } from "@/platform/db/inspections";
import { site } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { AI_SOURCES } from "../analytics";
import { enquiryMonths, monthsToType } from "../enquiries";
import type { TrafficFigure } from "../metrics";
import { type AnalyticsTraffic, analyticsTraffic, type SearchTraffic, searchTraffic, sourceOf, type SourceView } from "../traffic";
import { lastTest } from "../visit-test";
import { Count, dayText, figureHref, FIGURES, type Words, words } from "./figures";
import { Rows } from "@/platform/shell/rows";
import { type About, Sheet } from "./sheet";
import { EnquiryForm, TestButtons } from "./traffic-controls";

const link = "underline underline-offset-4";


/**
 * The traffic of one site from Search Console and Analytics, each with how fresh it is. `figure`: the one whose definition
 * and days are asked for; `to`: the last day of the window it was read from, when not the newest.
 */
export async function Traffic({ siteId, figure, to, help }: { siteId: string; figure?: TrafficFigure; to?: string; /** The way to the tutorial of each source that is not connected. */ help?: Help }) {
  const [w, gsc, ga4, search, analytics, [about]] = await Promise.all([
    words(),
    withoutQueryValues(sourceOf(siteId, "gsc")),
    withoutQueryValues(sourceOf(siteId, "ga4")),
    withoutQueryValues(searchTraffic(siteId)),
    withoutQueryValues(analyticsTraffic(siteId)),
    withoutQueryValues(db.select({ id: site.id, host: site.host, basePath: site.basePath, displayUrl: site.displayUrl, timeZone: site.timeZone }).from(site).where(eq(site.id, siteId))),
  ]);
  if (!about) return null;
  const { t } = w;
  const unused = [gsc, ga4].every(({ state, until }) => (state === "not_connected" || state === "skipped") && !until);
  return (
    <div className="grid grid-cols-1 min-w-0 gap-10" data-testid="traffic">
      {unused ? (
        <>
          <EmptyState title={t("empty")} description={t("emptyHelp")} action={<Link href={`/sites/${siteId}/connect`} className={buttonVariants()}>{t("connect")}</Link>} />
          {help?.unused && <div className="flex flex-wrap justify-center gap-x-6 gap-y-2">{help.unused}</div>}
        </>
      ) : (
        <>
          <FromAi source={ga4} data={analytics} words={w} />
          <Search siteId={siteId} source={gsc} data={search} words={w} help={help?.gsc} />
          <Index about={about} source={gsc} words={w} />
          <Analytics siteId={siteId} source={ga4} data={analytics} about={about} words={w} help={help?.ga4} />
          <ConnectionTest about={about} source={ga4} words={w} />
          <Enquiries siteId={siteId} words={w} />
        </>
      )}
      {figure && <Sheet metric={figure} to={to} about={about} words={w} />}
    </div>
  );
}

/** `unused`: with nothing connected the two ways stand side by side, so each has to say what it is for. */
type Help = { gsc?: ReactNode; ga4?: ReactNode; unused?: ReactNode };

/** What the page says first: how many of all sessions came from AI, or why that is not known. */
function FromAi({ source, data, words: w }: { source: SourceView; data: AnalyticsTraffic | null; words: Words }) {
  const { t } = w;
  const [ai, all] = [data?.ai.now ?? null, data?.sessions.now ?? null];
  const isKnown = data !== null && ai !== null && all !== null;
  const says = isKnown ? (!all ? "nothing" : ai ? "known" : "never") : source.state === "connected" ? "none" : "off";
  return (
    <div className="grid max-w-2xl gap-2" data-testid="traffic-from-ai">
      <h2 className="text-2xl font-medium text-balance">{t(`fromAi.${says}`, { hits: ai ?? 0, of: all ?? 0 })}</h2>
      {isKnown && all > 0 && <Gauge value={ai} of={all} />}
      {isKnown && <p className="text-xs text-muted-foreground">{dayText(data.from, w)} – {dayText(data.to, w)}. {t("fromAi.cookies")}</p>}
    </div>
  );
}

/** How far the days of a connected source reach and how it counts them. */
const Fresh = ({ kind, source, words: w }: { kind: "gsc" | "ga4"; source: SourceView; words: Words }) =>
  source.state === "connected" && source.until && <p data-testid="traffic-state">{w.t(kind === "gsc" ? "freshPacific" : "freshZone", { when: dayText(source.until, w), zone: source.zone ?? "" })}</p>;

/** Where a source stands, in words, before any figure of it. Nothing when its figures say it themselves. */
function State({ siteId, kind, source, words: w }: { siteId: string; kind: "gsc" | "ga4"; source: SourceView; words: Words }) {
  const { t } = w;
  const until = source.until ? dayText(source.until, w) : null;
  const connect = (
    <Link href={`/sites/${siteId}/connect`} className={link}>
      {t(source.state === "needs_attention" ? "fix" : "connect")}
    </Link>
  );
  if (source.state === "needs_attention") return <p className="text-sm text-destructive" data-testid="traffic-state">{until ? t("lostWith", { when: until }) : t("lost")} {connect}</p>;
  if (source.state !== "connected") return <p className="text-sm text-text-secondary" data-testid="traffic-state">{until ? t("goneWith", { when: until }) : t(`unknown.${kind}`)} {connect}</p>;
  return !until && <p className="text-sm text-text-secondary" data-testid="traffic-state">{t(source.sync.history ? "nothing" : "notRead")}</p>;
}

/** A count with the days before under it: a column of their own does not fit a phone, where the words wrap. */
function held(now: number, before: number | null, { t, format }: Words) {
  return (
    <>
      {format.number(now)}
      <span className="block text-xs whitespace-normal text-muted-foreground @3xl/main:whitespace-nowrap">{t("before", { value: before === null ? t("noData") : format.number(before) })}</span>
    </>
  );
}

/** A day Google gave nothing for is not drawn: a bar at zero would say that there was nothing. */
function Days({ label, days, from, to, words: w }: { label: string; days: { day: string; value: number }[]; from: string; to: string; words: Words }) {
  const missing = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1 - days.length;
  if (!days.length) return null;
  return (
    <div className="grid grid-cols-1 min-w-0 gap-2">
      <h3 className="text-sm font-medium">{label}</h3>
      <DayBars label={`${label}, ${dayText(from, w)} – ${dayText(to, w)}`} points={days.map(({ day, value }) => ({ label: dayText(day, w, false), value }))} />
      {missing > 0 && <p className="text-xs text-muted-foreground">{w.t("missingDays", { count: missing })}</p>}
    </div>
  );
}

function Search({ siteId, source, data, words: w, help }: { siteId: string; source: SourceView; data: SearchTraffic | null; words: Words; help?: ReactNode }) {
  const { t, format } = w;
  const figure = (metric: TrafficFigure) => ({ words: w, until: source.until!, collected: data!.collected, href: figureHref(siteId, metric) });
  const period = data ? `${dayText(data.from, w)} – ${dayText(data.to, w)}` : "";
  const table = (label: string, first: string, rows: SearchTraffic["queries"]) => (
    <Rows label={`${label}, ${period}`} empty={t("noRows")} head={[first, t("column.impressions"), t("column.clicks")]}
      rows={rows.map((row) => ({ key: row.key, cells: [row.key, held(row.impressions, row.before, w), format.number(row.clicks)] }))} />
  );
  return (
    <Panel variant="plain" title={t("search.title")} data-testid="traffic-search">
      <div className="grid grid-cols-1 min-w-0 gap-6">
        <State siteId={siteId} kind="gsc" source={source} words={w} />
        {source.state !== "connected" && help}
        {data && (
          <>
            <FigureRow className={FIGURES}>
              <Count metric="google_impressions" label={t("search.impressions")} unit="impressions" pair={data.impressions} {...figure("google_impressions")} />
              <Count metric="google_clicks" label={t("search.clicks")} unit="clicks" pair={data.clicks} {...figure("google_clicks")} />
              <Count metric="google_ai_impressions" label={t("search.ai")} unit="impressions" pair={data.ai} none={t("search.noAi")} lead={data.ai.now && data.impressions.now ? t("search.partOf", { count: data.impressions.now }) : undefined} {...figure("google_ai_impressions")} />
              <Count metric="price_impressions" label={t("search.price")} unit="impressions" pair={data.price.impressions} none={t("search.noneReported")} lead={!data.price.impressions.now || data.price.clicks.now === null ? undefined : t("unit.clicks", { count: data.price.clicks.now }) + "."} {...figure("price_impressions")} />
              {data.brand && <Count metric="brand_impressions" label={t("search.brand")} unit="impressions" pair={data.brand.impressions} none={t("search.noneReported")} lead={!data.brand.impressions.now || data.brand.clicks.now === null ? undefined : t("unit.clicks", { count: data.brand.clicks.now }) + "."} {...figure("brand_impressions")} />}
            </FigureRow>
            {!!source.sync.cut?.length && <p className="max-w-[56ch] text-sm">{t("cut")}</p>}
            <Days label={t("search.daily")} days={data.days} from={data.from} to={data.to} words={w} />
            {/* A top list of fewer than 28 days would read as one of 28. */}
            {data.collected === null && (
              <>
                {table(t("search.queries"), t("column.query"), data.queries)}
                {table(t("search.pages"), t("column.page"), data.pages)}
              </>
            )}
            <Explain>
              <Fresh kind="gsc" source={source} words={w} />
              <p>{t("search.anonymised")}</p>
            </Explain>
          </>
        )}
      </div>
    </Panel>
  );
}

async function Index({ about, source, words: w }: { about: About; source: SourceView; words: Words }) {
  const { t, format } = w;
  const rows = await withoutQueryValues(inspectionsOf(about.id));
  const sitemaps = source.sync.sitemaps;
  if (source.state !== "connected" && !rows.some(({ day }) => day) && !sitemaps) return null;
  const out = rows.filter((one) => isAlert(one)).length;
  const address = (path: string) => new URL(path, about.displayUrl).href;
  /** Asking Google to index a page has no API: the inspection in Search Console has the button. */
  const inspect = (path: string) => `https://search.google.com/search-console/inspect?${new URLSearchParams({ resource_id: source.property ?? "", id: address(path) })}`;
  return (
    <Panel variant="plain" title={t("index.title")} data-testid="traffic-index">
      <div className="grid grid-cols-1 min-w-0 gap-4">
        <FormMessage error={out ? t("index.alert", { count: out }) : null} />
        {rows.some(({ day }) => day) && (
          <p className="text-sm">
            {t("index.count", { count: rows.filter(({ verdict }) => indexState(verdict) === "in").length, all: rows.length })} <FigureLink metric="pages_indexed" href={figureHref(about.id, "pages_indexed")} />
          </p>
        )}
        {!rows.length ? (
          <p className="text-sm text-text-secondary">{t("index.noPages")}</p>
        ) : (
          // A list, not a table: an address and its state do not fit side by side on a phone.
          <ul aria-label={t("index.title")} className="grid grid-cols-1 gap-4 text-sm">
            {rows.map((one) => (
              <li key={one.pageId} className="grid grid-cols-1 justify-items-start gap-1">
                <span className="[overflow-wrap:anywhere]">{address(one.address)}</span>
                <Badge variant={({ in: "success", out: "danger", unknown: "neutral" } as const)[indexState(one.verdict)]}>{t(`index.${indexState(one.verdict)}`)}</Badge>
                {one.day && <span className="text-xs text-muted-foreground">{t("index.checked", { when: dayText(one.day, w), crawl: one.lastCrawl ? format.dateTime(one.lastCrawl, { dateStyle: "medium", timeZone: about.timeZone }) : t("noData") })}</span>}
                {indexState(one.verdict) === "out" && source.property && (
                  <a href={inspect(one.address)} target="_blank" rel="noreferrer" aria-label={`${t("index.request")}: ${address(one.address)}`} className={`${link} text-xs`}>
                    {t("index.request")}
                  </a>
                )}
              </li>
            ))}
          </ul>
        )}
        {sitemaps && (
          <section className="grid grid-cols-1 gap-2 text-sm">
            <h3 className="font-medium">{t("index.sitemaps")}</h3>
            {!sitemaps.length ? (
              <p className="text-text-secondary">{t("index.noSitemap")}</p>
            ) : (
              <ul className="grid grid-cols-1 gap-1 [overflow-wrap:anywhere]">
                {sitemaps.map((one) => (
                  <li key={one.path}>
                    {one.path}
                    <span className="block text-xs text-muted-foreground">{t("index.sitemap", { errors: one.errors, warnings: one.warnings, when: one.lastDownloaded ? format.dateTime(new Date(one.lastDownloaded), { dateStyle: "medium", timeZone: about.timeZone }) : t("noData") })}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </Panel>
  );
}

function Analytics({ siteId, source, data, about, words: w, help }: { siteId: string; source: SourceView; data: AnalyticsTraffic | null; about: About; words: Words; help?: ReactNode }) {
  const { t, format } = w;
  const figure = (metric: TrafficFigure) => ({ words: w, until: source.until!, collected: data!.collected, href: figureHref(siteId, metric) });
  const period = data ? `${dayText(data.from, w)} – ${dayText(data.to, w)}` : "";
  const table = (label: string, first: string, unit: "sessions" | "enquiries", rows: AnalyticsTraffic["sources"]) => (
    <Rows label={`${label}, ${period}`} empty={t("noRows")} head={[first, t(`column.${unit}`)]} rows={rows.map((row) => ({ key: row.key, cells: [row.key, held(row.now, row.before, w)] }))} />
  );
  const keyEvents = source.sync.keyEvents;
  return (
    <Panel variant="plain" title={t("analytics.title")} data-testid="traffic-analytics">
      <div className="grid grid-cols-1 min-w-0 gap-6">
        <State siteId={siteId} kind="ga4" source={source} words={w} />
        {source.state !== "connected" && help}
        {source.matches === false && <p className="text-sm text-destructive [overflow-wrap:anywhere]">{t("analytics.otherStream", { address: about.host + about.basePath })}</p>}
        {data && (
          <>
            <FigureRow className={FIGURES}>
              <Count metric="ai_sessions" label={t("analytics.ai")} unit="sessions" pair={data.ai} lead={data.sessions.now === null ? undefined : t("analytics.partOf", { count: data.sessions.now })} {...figure("ai_sessions")} />
              <Count metric="sessions" label={t("analytics.all")} unit="sessions" pair={data.sessions} {...figure("sessions")} />
              <Count metric="direct_sessions" label={t("analytics.direct")} unit="sessions" pair={data.direct} {...figure("direct_sessions")} />
              <Count metric="enquiries" label={t("analytics.enquiries")} unit="enquiries" pair={data.enquiries} {...figure("enquiries")} />
            </FigureRow>
            {!!source.sync.cut?.length && <p className="max-w-[56ch] text-sm">{t("cut")}</p>}
            <Days label={t("analytics.daily")} days={data.days} from={data.from} to={data.to} words={w} />
            {data.collected === null && (
              <>
                {table(t("analytics.sources"), t("column.source"), "sessions", data.sources)}
                {table(t("analytics.pages"), t("column.page"), "sessions", data.pages)}
                {!!keyEvents?.length && table(t("analytics.events"), t("column.event"), "enquiries", data.events)}
              </>
            )}
          </>
        )}
        {keyEvents?.length === 0 && <p className="text-sm">{t("analytics.noKeyEvents")}</p>}
        {(data || keyEvents) && (
          <Explain>
            <Fresh kind="ga4" source={source} words={w} />
            {data && <p>{t("analytics.lowerBound")}{data.removed > 0 && ` ${t("analytics.testOut", { count: data.removed })}`}</p>}
            {keyEvents && <p className="[overflow-wrap:anywhere]" data-testid="key-events">{keyEvents.length ? t("analytics.definition", { events: format.list(keyEvents) }) : t("analytics.keyEventsHow")}</p>}
          </Explain>
        )}
        {source.state === "connected" && (
          <Explain label={t("analytics.channel")}>
            <p>{t("analytics.channelWhy")}</p>
            <ol className="grid grid-cols-1 list-decimal gap-1 pl-5 [overflow-wrap:anywhere] marker:text-muted-foreground">
              {(["one", "two", "three"] as const).map((step) => (
                <li key={step}>
                  {t(`analytics.channelSteps.${step}`)}
                  {/* The app's own expression, so that both count the same. */}
                  {step === "two" && <div className="my-2"><CopyField value={AI_SOURCES} label={t("analytics.expression")} /></div>}
                </li>
              ))}
            </ol>
          </Explain>
        )}
      </div>
    </Panel>
  );
}

async function ConnectionTest({ about, source, words: w }: { about: About; source: SourceView; words: Words }) {
  const { t, format } = w;
  if (source.state !== "connected") return null;
  const test = await withoutQueryValues(lastTest(about.id));
  const when = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeStyle: "short", timeZone: about.timeZone });
  const address = about.host + about.basePath;
  return (
    <Panel variant="plain" title={t("test.title")} description={t("test.about")} data-testid="traffic-test">
      <div className="grid grid-cols-1 max-w-2xl gap-3 text-sm">
        {test?.status === "pending" ? (
          <>
            <p className="[overflow-wrap:anywhere]">{t("test.pending", { address, when: when(test.startedAt) })}</p>
            <TestButtons siteId={about.id} buttons={[{ what: "check", label: t("test.check"), primary: true }, { what: "skip", label: t("test.skip") }]} />
          </>
        ) : (
          <>
            {test && <p className="[overflow-wrap:anywhere]">
              {test.status === "arrived" ? t("test.arrived", { source: test.source ?? "", page: test.page ?? "", when: when(test.arrivedAt!) }) : test.status === "missing" ? t("test.missing", { when: when(test.startedAt) }) : t("test.skipped")}
            </p>}
            <TestButtons siteId={about.id} buttons={[{ what: "start", label: t(test ? "test.again" : "test.start") }, ...(test ? [] : [{ what: "skip" as const, label: t("test.skip") }])]} />
            {!test && <Explain label={t("test.howTitle")}><p className="[overflow-wrap:anywhere]">{t("test.how", { address })}</p></Explain>}
            {test?.status === "missing" && <Explain label={t("test.whyTitle")}><p>{t("test.why")}</p></Explain>}
          </>
        )}
      </div>
    </Panel>
  );
}

async function Enquiries({ siteId, words: w }: { siteId: string; words: Words }) {
  const { t, format } = w;
  const [months, typed] = await withoutQueryValues(Promise.all([monthsToType(siteId), enquiryMonths(siteId)]));
  const month = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Panel variant="plain" title={t("enquiries.title")} data-testid="traffic-enquiries">
      <div className="grid grid-cols-1 min-w-0 gap-5">
        {typed.length > 0 && <p className="text-sm"><FigureLink metric="enquiries_named" href={figureHref(siteId, "enquiries_named")} /></p>}
        {typed.length > 0 && (
          <Rows label={t("enquiries.table")} empty="" head={[t("enquiries.month"), t("enquiries.counted"), t("enquiries.named")]} rows={typed.map((one) => ({ key: one.month, cells: [month(one.month), one.counted === null ? t("noData") : format.number(one.counted), format.number(one.named)] }))} />
        )}
        <EnquiryForm siteId={siteId} months={months.map((value) => ({ value, label: month(value) }))} typed={Object.fromEntries(typed.map((one) => [one.month, one.named]))} />
        <Explain><p>{t("enquiries.about")}</p></Explain>
      </div>
    </Panel>
  );
}
