import type { ReactNode } from "react";
import { withoutQueryValues } from "@/platform/db/client";
import { indexState, inspectionsOf } from "@/platform/db/inspections";
import { type Metric, FigureSheet } from "@/platform/shell/figure-sheet";
import { enquiryMonths } from "../enquiries";
import { partOfFigure, type TrafficFigure } from "../metrics";
import { analyticsTraffic, type Pair, type SearchTraffic, searchTraffic, sourceOf } from "../traffic";
import { dayText, type Words, words } from "./figures";
import { readTraffic } from "./read";
import { Rows } from "@/platform/shell/rows";

export type About = { id: string; host: string; basePath: string; displayUrl: string; timeZone: string };

/** `to`: the last day of the window it was read from, when not the newest. */
export async function TrafficSheet({ siteId, metric, to }: { siteId: string; metric: TrafficFigure; to?: string }) {
  const [w, { about }] = await Promise.all([words(), readTraffic(siteId)]);
  return about && <Sheet metric={metric} to={to} about={about} words={w} />;
}

/** What a figure means, what it was counted from and the stored days or rows behind it. */
async function Sheet({ metric, to, about, words: w }: { metric: TrafficFigure; to?: string; about: About; words: Words }) {
  const { t, format } = w;
  const back = `/sites/${about.id}/traffic?part=${partOfFigure(metric)}`;
  const counted = (value: number | null | undefined) => (value === null || value === undefined ? null : format.number(value));
  const table = (first: string, rows: { key: string; value: number }[]) => (
    <Rows isTitled={false} label={t(`sheet.rows`)} empty={t("noRows")} head={[first, t("sheet.value")]} rows={rows.map(({ key, value }) => ({ key, cells: [key, format.number(value)] }))} />
  );
  const byDay = (rows: { day: string; value: number }[]) => table(t("sheet.day"), rows.map(({ day, value }) => ({ key: dayText(day, w), value })));
  const queries = ({ rows, others, otherValue }: SearchTraffic["named"]["price"]) => table(t("column.query"), others ? [...rows, { key: t("sheet.others", { count: others }), value: otherValue }] : rows);
  const sheet = (props: { value: string | null; of: string; measured: string | null; reference?: string; children: ReactNode }) => (
    <FigureSheet metric={metric satisfies Metric} back={back} {...props} />
  );
  const kind = metric === "sessions" || metric === "ai_sessions" || metric === "direct_sessions" || metric.startsWith("enquiries") ? "ga4" : "gsc";
  const source = await withoutQueryValues(sourceOf(about.id, kind));
  const measured = source.until ? dayText(source.until, w) : null;
  const property = source.property ?? t("noData");
  const address = about.host + about.basePath;
  if (metric === "pages_indexed") {
    const rows = await withoutQueryValues(inspectionsOf(about.id));
    return sheet({
      value: rows.some(({ day }) => day) ? t("index.count", { count: rows.filter(({ verdict }) => indexState(verdict) === "in").length, all: rows.length }) : null,
      of: t("sheet.studied", { property }),
      measured: rows.flatMap(({ day }) => (day ? [day] : [])).sort().map((day) => dayText(day, w)).at(-1) ?? null,
      children: <Rows isTitled={false} label={t("sheet.rows")} empty={t("index.noPages")} head={[t("column.page"), t("index.title")]} rows={rows.map((one) => ({ key: one.pageId, cells: [new URL(one.address, about.displayUrl).href, t(`index.${indexState(one.verdict)}`)] }))} />,
    });
  }
  if (metric === "enquiries_named") {
    const typed = await withoutQueryValues(enquiryMonths(about.id));
    const month = (day: string) => format.dateTime(new Date(`${day}T12:00:00Z`), { month: "long", year: "numeric", timeZone: "UTC" });
    return sheet({ value: counted(typed[0]?.named), of: t("sheet.typed"), measured: typed[0] ? month(typed[0].month) : null, children: table(t("enquiries.month"), typed.map((one) => ({ key: month(one.month), value: one.named }))) });
  }
  // The source follows from the figure, never from which one happens to have data.
  const search = kind === "gsc" ? await withoutQueryValues(searchTraffic(about.id, to)) : null;
  const analytics = kind === "ga4" ? await withoutQueryValues(analyticsTraffic(about.id, to)) : null;
  const data = search ?? analytics;
  if (!data) return sheet({ value: null, of: t("sheet.of", { property, address }), measured, children: <p className="text-sm text-text-secondary">{t("noData")}</p> });
  const [pair, rows] = search
    ? {
        google_impressions: [search.impressions, byDay(search.days)],
        google_clicks: [search.clicks, byDay(search.clicksDaily)],
        google_ai_impressions: [search.ai, byDay(search.aiDaily)],
        price_impressions: [search.price.impressions, queries(search.named.price)],
        brand_impressions: [search.brand?.impressions, queries(search.named.brand)],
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
