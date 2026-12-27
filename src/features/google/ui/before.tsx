import { FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { withoutQueryValues } from "@/platform/db/client";
import { addDays, dayIn } from "@/lib/days";
import type { TrafficFigure } from "../metrics";
import { analyticsTraffic, searchTraffic, sourceOf, windowOf } from "../traffic";
import { Count, dayText, figureHref, FIGURES, words } from "./figures";

/** The 28 days before point zero was measured, from what Google keeps: the "before" every later change is held against. */
export async function BeforePointZero({ siteId, at }: { siteId: string; at: Date }) {
  const [w, gsc, ga4] = await Promise.all([words(), withoutQueryValues(sourceOf(siteId, "gsc")), withoutQueryValues(sourceOf(siteId, "ga4"))]);
  const { t } = w;
  const read = [gsc, ga4].map((source) => {
    if (!source.until) return null;
    const end = addDays(dayIn(at, source.zone!), -1);
    return { source, end, complete: source.until >= end };
  });
  if (!read[0] && !read[1]) return null;
  const [search, analytics] = await Promise.all([read[0]?.complete ? withoutQueryValues(searchTraffic(siteId, read[0].end)) : null, read[1]?.complete ? withoutQueryValues(analyticsTraffic(siteId, read[1].end)) : null]);
  const figure = (i: 0 | 1, metric: TrafficFigure) => ({ words: w, until: read[i]!.source.until!, href: figureHref(siteId, metric, read[i]!.end) });
  /** Each source counts days in its own zone, so each has its own period. */
  const periods = read.flatMap((one, i) => (one ? [t(i ? "beforeZero.periodAnalytics" : "beforeZero.periodSearch", { from: dayText(windowOf(one.end).from, w), to: dayText(one.end, w) })] : []));
  return (
    <Panel variant="plain" title={t("beforeZero.title")} description={t("beforeZero.about", { periods: periods.join(" ") })} data-testid="report-before">
      <div className="grid grid-cols-1 min-w-0 gap-4">
        {read.map((one, i) => one && !one.complete && <p key={i} className="text-sm">{t(i ? "beforeZero.lateAnalytics" : "beforeZero.lateSearch", { until: dayText(one.source.until!, w), end: dayText(one.end, w) })}</p>)}
        <FigureRow className={FIGURES}>
          {search && (
            <>
              <Count metric="google_impressions" label={t("search.impressions")} unit="impressions" pair={search.impressions} collected={search.collected} {...figure(0, "google_impressions")} />
              <Count metric="google_clicks" label={t("search.clicks")} unit="clicks" pair={search.clicks} collected={search.collected} {...figure(0, "google_clicks")} />
              <Count metric="google_ai_impressions" label={t("search.ai")} unit="impressions" pair={search.ai} collected={search.collected} none={t("search.noAi")} {...figure(0, "google_ai_impressions")} />
            </>
          )}
          {analytics && (
            <>
              <Count metric="ai_sessions" label={t("analytics.ai")} unit="sessions" pair={analytics.ai} collected={analytics.collected} {...figure(1, "ai_sessions")} />
              <Count metric="enquiries" label={t("analytics.enquiries")} unit="enquiries" pair={analytics.enquiries} collected={analytics.collected} {...figure(1, "enquiries")} />
            </>
          )}
        </FigureRow>
        {analytics && <p className="max-w-[56ch] text-xs text-muted-foreground">{t("analytics.lowerBound")}</p>}
      </div>
    </Panel>
  );
}
