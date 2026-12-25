import { eq } from "drizzle-orm";
import Link from "next/link";
import type { ReactNode } from "react";
import { CopyField } from "@/components/copy-field";
import { DayBars } from "@/components/day-bars";
import { EmptyState } from "@/components/empty-state";
import { FigureRow } from "@/components/figure";
import { FormMessage } from "@/components/form-message";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { db, withoutQueryValues } from "@/platform/db/client";
import { indexState, inspectionsOf, isAlert } from "@/platform/db/inspections";
import { site } from "@/platform/db/schema";
import { type Metric, FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { AI_SOURCES } from "../analytics";
import { enquiryMonths, monthsToType } from "../enquiries";
import type { TrafficFigure } from "../metrics";
import { type AnalyticsTraffic, analyticsTraffic, type Pair, type SearchTraffic, searchTraffic, sourceOf, type SourceView } from "../traffic";
import { lastTest } from "../visit-test";
import { Count, dayText, figureHref, FIGURES, type Words, words } from "./figures";
import { EnquiryForm, TestButtons } from "./traffic-controls";

const link = "underline underline-offset-4";
const COUNTED = "text-right tabular-nums";

type About = { id: string; host: string; basePath: string; displayUrl: string; timeZone: string };

/**
 * The traffic of one site from Search Console and Analytics, each with how fresh it is. `figure`: the one whose definition
 * and days are asked for; `to`: the last day of the window it was read from, when not the newest.
 */
export async function Traffic({ siteId, figure, to }: { siteId: string; figure?: TrafficFigure; to?: string }) {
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
        <EmptyState title={t("empty")} description={t("emptyHelp")} action={<Link href={`/sites/${siteId}/connect`} className={buttonVariants()}>{t("connect")}</Link>} />
      ) : (
        <>
          <Search siteId={siteId} source={gsc} data={search} words={w} />
          <Index about={about} source={gsc} words={w} />
          <Analytics siteId={siteId} source={ga4} data={analytics} about={about} words={w} />
          <ConnectionTest about={about} source={ga4} words={w} />
          <Enquiries siteId={siteId} words={w} />
          {/* Nothing is read from the server's logs, and a tab with "bots" in its name must not let that be assumed. */}
          <p className="text-sm text-text-secondary">{t("botLogs")}</p>
        </>
      )}
      {figure && <Sheet metric={figure} to={to} about={about} words={w} />}
    </div>
  );
}

/** What a figure means, what it was counted from and the stored days or rows behind it. */
async function Sheet({ metric, to, about, words: w }: { metric: TrafficFigure; to?: string; about: About; words: Words }) {
  const { t, format } = w;
  const back = `/sites/${about.id}/traffic`;
  const counted = (value: number | null | undefined) => (value === null || value === undefined ? null : format.number(value));
  const table = (first: string, rows: { key: string; value: number }[]) => (
    <Rows label={t(`sheet.rows`)} empty={t("noRows")} head={[first, t("sheet.value")]} rows={rows.map(({ key, value }) => ({ key, cells: [key, format.number(value)] }))} />
  );
  const byDay = (rows: { day: string; value: number }[]) => table(t("sheet.day"), rows.map(({ day, value }) => ({ key: dayText(day, w), value })));
  const sheet = (props: { value: string | null; of: string; measured: string | null; reference?: string; children: ReactNode }) => (
    <FigureSheet metric={metric satisfies Metric} back={back} {...props} />
  );
  const source = await withoutQueryValues(sourceOf(about.id, metric === "sessions" || metric.startsWith("ai_") || metric === "direct_sessions" || metric.startsWith("enquiries") ? "ga4" : "gsc"));
  const measured = source.until ? dayText(source.until, w) : null;
  const property = source.property ?? t("noData");
  const address = about.host + about.basePath;
  if (metric === "pages_indexed") {
    const rows = await withoutQueryValues(inspectionsOf(about.id));
    return sheet({
      value: rows.some(({ day }) => day) ? t("index.count", { count: rows.filter(({ verdict }) => indexState(verdict) === "in").length, all: rows.length }) : null,
      of: t("sheet.studied", { property }),
      measured: rows.flatMap(({ day }) => (day ? [day] : [])).sort().map((day) => dayText(day, w)).at(-1) ?? null,
      children: <Rows label={t("sheet.rows")} empty={t("index.noPages")} head={[t("column.page"), t("index.title")]} rows={rows.map((one) => ({ key: one.pageId, cells: [new URL(one.address, about.displayUrl).href, t(`index.${indexState(one.verdict)}`)] }))} />,
    });
  }
  if (metric === "enquiries_named") {
    const typed = await withoutQueryValues(enquiryMonths(about.id));
    const month = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
    return sheet({ value: counted(typed[0]?.named), of: t("sheet.typed"), measured: typed[0] ? month(typed[0].month) : null, children: table(t("enquiries.month"), typed.map((one) => ({ key: month(one.month), value: one.named }))) });
  }
  const search = metric === "sessions" || metric === "ai_sessions" || metric === "direct_sessions" || metric === "enquiries" ? null : await withoutQueryValues(searchTraffic(about.id, to));
  const analytics = search ? null : await withoutQueryValues(analyticsTraffic(about.id, to));
  const data = search ?? analytics;
  if (!data) return sheet({ value: null, of: t("sheet.of", { property, address }), measured, children: <p className="text-sm text-text-secondary">{t("noData")}</p> });
  const [pair, rows] = search
    ? {
        google_impressions: [search.impressions, byDay(search.days)],
        google_clicks: [search.clicks, byDay(search.clicksDaily)],
        google_ai_impressions: [search.ai, byDay(search.aiDaily)],
        price_impressions: [search.price.impressions, table(t("column.query"), search.named.price)],
        brand_impressions: [search.brand?.impressions, table(t("column.query"), search.named.brand)],
      }[metric as "google_impressions"]
    : {
        sessions: [analytics!.sessions, byDay(analytics!.sessionsDaily)],
        ai_sessions: [analytics!.ai, byDay(analytics!.days)],
        direct_sessions: [analytics!.direct, byDay(analytics!.directDaily)],
        enquiries: [analytics!.enquiries, byDay(analytics!.enquiriesDaily)],
      }[metric as "sessions"];
  const read = pair as Pair | undefined;
  return sheet({
    value: data.collected !== null ? t("collected", { days: data.collected }) : counted(read?.now),
    of: `${t("sheet.of", { property, address })} ${dayText(data.from, w)} – ${dayText(data.to, w)}.`,
    measured,
    reference: read && read.before !== null ? t("before", { value: format.number(read.before) }) : undefined,
    children: rows as ReactNode,
  });
}

/** Where a source stands, in words, before any figure of it. */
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
  return (
    <p className="text-sm text-text-secondary" data-testid="traffic-state">
      {until ? t(kind === "gsc" ? "freshPacific" : "freshZone", { when: until, zone: source.zone ?? "" }) : t(source.sync.history ? "nothing" : "notRead")}
    </p>
  );
}

function Rows({ label, head, rows, empty }: { label: string; head: string[]; rows: { key: string; cells: ReactNode[] }[]; empty: string }) {
  return (
    <section className="grid grid-cols-1 min-w-0 gap-2">
      <h3 className="text-sm font-medium">{label}</h3>
      {!rows.length ? (
        <p className="text-sm text-text-secondary">{empty}</p>
      ) : (
        <Table aria-label={label}>
          <TableHeader>
            <TableRow>
              {head.map((one, i) => (
                <TableHead key={one} scope="col" className={i ? "py-2 text-right whitespace-normal @3xl/main:min-w-40" : "w-full"}>
                  {one}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ key, cells: [first, ...rest] }) => (
              <TableRow key={key}>
                {/* Text of a visitor or of a website: shown as text, broken where it has to be. */}
                <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">
                  {first}
                </TableHead>
                {rest.map((cell, i) => (
                  <TableCell key={i} className={`align-top ${COUNTED}`}>
                    {cell}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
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

function Search({ siteId, source, data, words: w }: { siteId: string; source: SourceView; data: SearchTraffic | null; words: Words }) {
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
        {data && (
          <>
            <FigureRow className={FIGURES}>
              <Count metric="google_impressions" label={t("search.impressions")} unit="impressions" pair={data.impressions} {...figure("google_impressions")} />
              <Count metric="google_clicks" label={t("search.clicks")} unit="clicks" pair={data.clicks} {...figure("google_clicks")} />
              <Count metric="google_ai_impressions" label={t("search.ai")} unit="impressions" pair={data.ai} none={t("search.noAi")} lead={data.ai.now && data.impressions.now ? t("search.partOf", { count: data.impressions.now }) : undefined} {...figure("google_ai_impressions")} />
              <Count metric="price_impressions" label={t("search.price")} unit="impressions" pair={data.price.impressions} none={t("search.noneReported")} lead={!data.price.impressions.now || data.price.clicks.now === null ? undefined : t("unit.clicks", { count: data.price.clicks.now }) + "."} {...figure("price_impressions")} />
              {data.brand && <Count metric="brand_impressions" label={t("search.brand")} unit="impressions" pair={data.brand.impressions} none={t("search.noneReported")} lead={!data.brand.impressions.now || data.brand.clicks.now === null ? undefined : t("unit.clicks", { count: data.brand.clicks.now }) + "."} {...figure("brand_impressions")} />}
            </FigureRow>
            {!!source.sync.cut?.length && <p className="max-w-2xl text-sm">{t("cut")}</p>}
            <Days label={t("search.daily")} days={data.days} from={data.from} to={data.to} words={w} />
            {/* A top list of fewer than 28 days would read as one of 28. */}
            {data.collected === null && (
              <>
                {table(t("search.queries"), t("column.query"), data.queries)}
                <p className="max-w-2xl text-xs text-muted-foreground">{t("search.anonymised")}</p>
                {table(t("search.pages"), t("column.page"), data.pages)}
              </>
            )}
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

function Analytics({ siteId, source, data, about, words: w }: { siteId: string; source: SourceView; data: AnalyticsTraffic | null; about: About; words: Words }) {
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
        {source.matches === false && <p className="text-sm text-destructive [overflow-wrap:anywhere]">{t("analytics.otherStream", { address: about.host + about.basePath })}</p>}
        {data && (
          <>
            <FigureRow className={FIGURES}>
              <Count metric="ai_sessions" label={t("analytics.ai")} unit="sessions" pair={data.ai} lead={data.sessions.now === null ? undefined : t("analytics.partOf", { count: data.sessions.now })} {...figure("ai_sessions")} />
              <Count metric="sessions" label={t("analytics.all")} unit="sessions" pair={data.sessions} {...figure("sessions")} />
              <Count metric="direct_sessions" label={t("analytics.direct")} unit="sessions" pair={data.direct} {...figure("direct_sessions")} />
              <Count metric="enquiries" label={t("analytics.enquiries")} unit="enquiries" pair={data.enquiries} {...figure("enquiries")} />
            </FigureRow>
            {!!source.sync.cut?.length && <p className="max-w-2xl text-sm">{t("cut")}</p>}
            <p className="max-w-2xl text-xs text-muted-foreground">
              {t("analytics.lowerBound")}
              {data.removed > 0 && ` ${t("analytics.testOut", { count: data.removed })}`}
            </p>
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
        {keyEvents && (
          <p className="max-w-2xl text-sm [overflow-wrap:anywhere]" data-testid="key-events">{keyEvents.length ? t("analytics.definition", { events: format.list(keyEvents) }) : t("analytics.noKeyEvents")}</p>
        )}
        {source.state === "connected" && (
          <section className="grid grid-cols-1 max-w-2xl gap-2 text-sm">
            <h3 className="font-medium">{t("analytics.channel")}</h3>
            <p className="text-text-secondary">{t("analytics.channelWhy")}</p>
            <ol className="grid grid-cols-1 list-decimal gap-1 pl-5 [overflow-wrap:anywhere] marker:text-muted-foreground">
              {(["one", "two", "three"] as const).map((step) => (
                <li key={step}>
                  {t(`analytics.channelSteps.${step}`)}
                  {/* The app's own expression, so that both count the same. */}
                  {step === "two" && <div className="my-2"><CopyField value={AI_SOURCES} label={t("analytics.expression")} /></div>}
                </li>
              ))}
            </ol>
          </section>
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
            <p className="[overflow-wrap:anywhere]">
              {test?.status === "arrived" ? t("test.arrived", { source: test.source ?? "", page: test.page ?? "", when: when(test.arrivedAt!) }) : test?.status === "missing" ? t("test.missing", { when: when(test.startedAt) }) : test ? t("test.skipped") : t("test.how", { address })}
            </p>
            {test?.status === "missing" && <p className="text-text-secondary">{t("test.why")}</p>}
            <TestButtons siteId={about.id} buttons={[{ what: "start", label: t(test ? "test.again" : "test.start") }, ...(test ? [] : [{ what: "skip" as const, label: t("test.skip") }])]} />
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
    <Panel variant="plain" title={t("enquiries.title")} description={t("enquiries.about")} data-testid="traffic-enquiries">
      <div className="grid grid-cols-1 min-w-0 gap-5">
        {typed.length > 0 && <p className="text-sm"><FigureLink metric="enquiries_named" href={figureHref(siteId, "enquiries_named")} /></p>}
        {typed.length > 0 && (
          <Rows label={t("enquiries.table")} empty="" head={[t("enquiries.month"), t("enquiries.counted"), t("enquiries.named")]} rows={typed.map((one) => ({ key: one.month, cells: [month(one.month), one.counted === null ? t("noData") : format.number(one.counted), format.number(one.named)] }))} />
        )}
        <EnquiryForm siteId={siteId} months={months.map((value) => ({ value, label: month(value) }))} typed={Object.fromEntries(typed.map((one) => [one.month, one.named]))} />
      </div>
    </Panel>
  );
}
