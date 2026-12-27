import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { CopyField } from "@/components/copy-field";
import { FormMessage } from "@/components/form-message";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { withoutQueryValues } from "@/platform/db/client";
import { indexState, inspectionsOf, isAlert } from "@/platform/db/inspections";
import { WhereFrom } from "@/platform/shell/calm";
import { Explain } from "@/platform/shell/explain";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { AI_SOURCES } from "../analytics";
import { enquiryMonths, monthsToType } from "../enquiries";
import type { AnalyticsTraffic, SearchTraffic, SourceView } from "../traffic";
import { lastTest } from "../visit-test";
import { Days, dayText, figureHref, figureRows, type Words, words } from "./figures";
import { readTraffic } from "./read";
import type { About } from "./sheet";
import { EnquiryForm, TestButtons } from "./traffic-controls";

// The parts of the traffic page that are Google's. What the first view of the page says already is not said again.

const link = "underline underline-offset-4";
/** `help`: the way to the tutorial, while the source is not connected. */
type Part = { siteId: string; help?: ReactNode };

/** What Search Console says: how often Google shows the website, for what, and which studied pages it holds. */
export async function GooglePart({ siteId, help }: Part) {
  const [w, { gsc, search, about }, rows] = await Promise.all([words(), readTraffic(siteId), withoutQueryValues(inspectionsOf(siteId))]);
  if (!about) return null;
  return (
    <div className="grid grid-cols-1 min-w-0 gap-10">
      <Search siteId={siteId} source={gsc} data={search} words={w} help={help} />
      <Index about={about} source={gsc} rows={rows} words={w} />
      {search && (
        <WhereFrom>
          <Fresh kind="gsc" source={gsc} words={w} />
          <p>{w.t("search.anonymised")}</p>
          {!!gsc.sync.cut?.length && <p>{w.t("cut")}</p>}
        </WhereFrom>
      )}
    </div>
  );
}

/** What Analytics says: the sessions beside those from AI, where they come from, and a test of the connection. */
export async function AnalyticsPart({ siteId, help }: Part) {
  const [w, { ga4, analytics: data, about }, test] = await Promise.all([words(), readTraffic(siteId), withoutQueryValues(lastTest(siteId))]);
  if (!about) return null;
  const { t, format } = w;
  const keyEvents = ga4.sync.keyEvents;
  return (
    <div className="grid grid-cols-1 min-w-0 gap-10">
      <Analytics siteId={siteId} source={ga4} data={data} about={about} words={w} help={help} />
      {ga4.state === "connected" && <ConnectionTest about={about} test={test} words={w} />}
      {(data || keyEvents) && (
        <WhereFrom>
          <Fresh kind="ga4" source={ga4} words={w} />
          {data && <p>{t("analytics.lowerBound")}{data.removed > 0 && ` ${t("analytics.testOut", { count: data.removed })}`}</p>}
          {keyEvents && <p className="[overflow-wrap:anywhere]" data-testid="key-events">{keyEvents.length ? t("analytics.definition", { events: format.list(keyEvents) }) : t("analytics.keyEventsHow")}</p>}
          {data && !!ga4.sync.cut?.length && <p>{t("cut")}</p>}
        </WhereFrom>
      )}
    </div>
  );
}

/** How far the days of a connected source reach and how it counts them. */
const Fresh = ({ kind, source, words: w }: { kind: "gsc" | "ga4"; source: SourceView; words: Words }) =>
  source.state === "connected" && source.until && <p data-testid="traffic-state">{w.t(kind === "gsc" ? "freshPacific" : "freshZone", { when: dayText(source.until, w), zone: source.zone ?? "" })}</p>;

/** Where a source stands, in words, before any figure of it. Nothing when its figures say it themselves, or the first view does because it shows an old one. */
function State({ siteId, kind, source, isShown, help, words: w }: { siteId: string; kind: "gsc" | "ga4"; source: SourceView; /** A large figure of it stands above. */ isShown: boolean; help?: ReactNode; words: Words }) {
  const { t } = w;
  const until = source.until ? dayText(source.until, w) : null;
  const connect = (
    <Link href={`/sites/${siteId}/connect?open=google`} className={link}>
      {t(source.state === "needs_attention" ? "fix" : "connect")}
    </Link>
  );
  if (until && isShown && source.state !== "connected") return null;
  if (source.state === "needs_attention") return <><p className="text-sm text-destructive" data-testid="traffic-state">{until ? t("lostWith", { when: until }) : t("lost")} {connect}</p>{help}</>;
  if (source.state !== "connected") return <><p className="text-sm text-text-secondary" data-testid="traffic-state">{until ? t("goneWith", { when: until }) : t(`unknown.${kind}`)} {connect}</p>{help}</>;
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

async function FigureTable({ label, rows }: { label: string; rows: ReturnType<typeof figureRows> }) {
  const t = await getTranslations("overview.table");
  return <Rows isTitled={false} label={label} empty="" head={[t("figure"), t("now"), t("previous")]} rows={rows} />;
}

function Search({ siteId, source, data, words: w, help }: { siteId: string; source: SourceView; data: SearchTraffic | null; words: Words; help?: ReactNode }) {
  const { t, format } = w;
  const period = data ? `${dayText(data.from, w)} – ${dayText(data.to, w)}` : "";
  const clicks = ({ impressions, clicks: { now } }: SearchTraffic["price"]) => (!impressions.now || now === null ? undefined : `${t("unit.clicks", { count: now })}.`);
  const table = (label: string, first: string, rows: SearchTraffic["queries"]) => (
    <Rows isClosed label={`${label}, ${period}`} empty={t("noRows")} head={[first, t("column.impressions"), t("column.clicks")]}
      rows={rows.map((row) => ({ key: row.key, cells: [row.key, held(row.impressions, row.before, w), format.number(row.clicks)] }))} />
  );
  return (
    <Panel variant="plain" title={t("search.title")} data-testid="traffic-search">
      <div className="grid grid-cols-1 min-w-0 gap-6">
        <State siteId={siteId} kind="gsc" source={source} isShown={(data?.clicks.now ?? null) !== null} help={help} words={w} />
        {data && (
          <>
            <FigureTable
              label={t("search.title")}
              rows={figureRows([
                { metric: "google_impressions", label: t("search.impressions"), unit: "impressions", pair: data.impressions },
                { metric: "google_ai_impressions", label: t("search.ai"), unit: "impressions", pair: data.ai, none: t("search.noAi"), lead: data.ai.now && data.impressions.now ? t("search.partOf", { count: data.impressions.now }) : undefined },
                { metric: "price_impressions", label: t("search.price"), unit: "impressions", pair: data.price.impressions, none: t("search.noneReported"), lead: clicks(data.price) },
                ...(data.brand ? [{ metric: "brand_impressions", label: t("search.brand"), unit: "impressions", pair: data.brand.impressions, none: t("search.noneReported"), lead: clicks(data.brand) } as const] : []),
              ], { siteId, collected: data.collected, words: w })}
            />
            {data.days.length > 0 && <Explain isWide label={t("search.daily")}><Days label={t("search.daily")} isTitled={false} days={data.days} from={data.from} to={data.to} words={w} /></Explain>}
            {/* A top list of fewer than 28 days would read as one of 28. */}
            {data.collected === null && (
              <>
                {table(t("search.queries"), t("column.query"), data.queries)}
                {table(t("search.pages"), t("column.page"), data.pages)}
              </>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

function Index({ about, source, rows, words: w }: { about: About; source: SourceView; rows: Awaited<ReturnType<typeof inspectionsOf>>; words: Words }) {
  const { t, format } = w;
  const sitemaps = source.sync.sitemaps;
  if (source.state !== "connected" && !rows.some(({ day }) => day) && !sitemaps) return null;
  const out = rows.filter((one) => isAlert(one)).length;
  const address = (path: string) => new URL(path, about.displayUrl).href;
  /** Asking Google to index a page has no API: the inspection in Search Console has the button. */
  const inspect = (path: string) => `https://search.google.com/search-console/inspect?${new URLSearchParams({ resource_id: source.property ?? "", id: address(path) })}`;
  const head = [t("column.page"), t("status")];
  const listed = (state: "out" | "unknown" | "in", variant: "danger" | "neutral" | "success") =>
    rows.filter(({ verdict }) => indexState(verdict) === state).map((one) => ({
      key: one.pageId,
      cells: [
        <>
          {one.address}
          {one.day && <span className="block text-xs text-muted-foreground">{t("index.checked", { when: dayText(one.day, w), crawl: one.lastCrawl ? format.dateTime(one.lastCrawl, { dateStyle: "medium", timeZone: about.timeZone }) : t("noData") })}</span>}
          {state === "out" && source.property && (
            <a href={inspect(one.address)} target="_blank" rel="noreferrer" aria-label={`${t("index.request")}: ${address(one.address)}`} className={`${link} text-xs`}>
              {t("index.request")}
            </a>
          )}
        </>,
        <Badge key="state" variant={variant}>{t(`index.${state}`)}</Badge>,
      ],
    }));
  // Those Google holds need nobody, so they stand closed under the ones it does not.
  const held = listed("in", "success");
  return (
    <Panel variant="plain" title={t("index.title")} data-testid="traffic-index">
      <div className="grid grid-cols-1 min-w-0 gap-4">
        <FormMessage error={out ? t("index.alert", { count: out }) : null} />
        {rows.some(({ day }) => day) && (
          <p className="text-sm">
            {t("index.count", { count: rows.filter(({ verdict }) => indexState(verdict) === "in").length, all: rows.length })} <FigureLink metric="pages_indexed" href={figureHref(about.id, "pages_indexed")} />
          </p>
        )}
        {(!held.length || held.length < rows.length) && <Rows isTitled={false} label={t("index.title")} empty={t("index.noPages")} head={head} rows={[...listed("out", "danger"), ...listed("unknown", "neutral")]} />}
        {held.length > 0 && <Rows isClosed label={`${t("index.in")} (${format.number(held.length)})`} empty="" head={head} rows={held} />}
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
  const { t } = w;
  const period = data ? `${dayText(data.from, w)} – ${dayText(data.to, w)}` : "";
  const table = (label: string, first: string, unit: "sessions" | "enquiries", rows: AnalyticsTraffic["sources"]) => (
    <Rows isClosed label={`${label}, ${period}`} empty={t("noRows")} head={[first, t(`column.${unit}`)]} rows={rows.map((row) => ({ key: row.key, cells: [row.key, held(row.now, row.before, w)] }))} />
  );
  const keyEvents = source.sync.keyEvents;
  const isShown = (data?.ai.now ?? null) !== null && data?.sessions.now !== null;
  return (
    <Panel variant="plain" title={t("analytics.title")} data-testid="traffic-analytics">
      <div className="grid grid-cols-1 min-w-0 gap-6">
        <State siteId={siteId} kind="ga4" source={source} isShown={isShown} help={help} words={w} />
        {/* Of figures that are there the first view has said it. */}
        {source.matches === false && !isShown && <p className="text-sm text-destructive [overflow-wrap:anywhere]">{t("analytics.otherStream", { address: about.host + about.basePath })}</p>}
        {data && (
          <>
            <FigureTable
              label={t("analytics.title")}
              rows={figureRows([
                { metric: "sessions", label: t("analytics.all"), unit: "sessions", pair: data.sessions },
                { metric: "direct_sessions", label: t("analytics.direct"), unit: "sessions", pair: data.direct },
                { metric: "enquiries", label: t("analytics.enquiries"), unit: "enquiries", pair: data.enquiries },
              ], { siteId, collected: data.collected, words: w })}
            />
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

function ConnectionTest({ about, test, words: w }: { about: About; test: Awaited<ReturnType<typeof lastTest>>; words: Words }) {
  const { t, format } = w;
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

/** What Analytics counted beside what customers said, month by month. */
export async function EnquiriesPart({ siteId }: { siteId: string }) {
  const [{ t, format }, [months, typed]] = await Promise.all([words(), withoutQueryValues(Promise.all([monthsToType(siteId), enquiryMonths(siteId)]))]);
  const month = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Panel variant="plain" title={t("enquiries.title")} data-testid="traffic-enquiries">
      <div className="grid grid-cols-1 min-w-0 gap-5">
        {typed.length > 0 && <p className="text-sm"><FigureLink metric="enquiries_named" href={figureHref(siteId, "enquiries_named")} /></p>}
        {typed.length > 0 && (
          <Rows label={t("enquiries.table")} empty="" head={[t("enquiries.month"), t("enquiries.counted"), t("enquiries.named")]} rows={typed.map((one) => ({ key: one.month, cells: [month(one.month), one.counted === null ? t("noData") : format.number(one.counted), format.number(one.named)] }))} />
        )}
        <EnquiryForm siteId={siteId} months={months.map((value) => ({ value, label: month(value) }))} typed={Object.fromEntries(typed.map((one) => [one.month, one.named]))} />
        <WhereFrom><p>{t("enquiries.about")}</p></WhereFrom>
      </div>
    </Panel>
  );
}
