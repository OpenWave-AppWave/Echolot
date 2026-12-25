import { FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { withoutQueryValues } from "@/platform/db/client";
import { addDays, dayIn } from "../days";
import { analyticsTraffic, searchTraffic, sourceOf, windowOf } from "../traffic";
import { Count, dayText, words } from "./figures";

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
  const window = windowOf((read[0] ?? read[1])!.end);
  const figure = (one: (typeof read)[number]) => ({ words: w, until: one!.source.until! });
  return (
    <Panel variant="plain" title={t("beforeZero.title")} description={t("beforeZero.about", { from: dayText(window.from, w), to: dayText(window.to, w) })} data-testid="report-before">
      <div className="grid grid-cols-1 min-w-0 gap-4">
        {read.map((one, i) => one && !one.complete && <p key={i} className="text-sm">{t(i ? "beforeZero.lateAnalytics" : "beforeZero.lateSearch", { until: dayText(one.source.until!, w), end: dayText(one.end, w) })}</p>)}
        <FigureRow className="@3xl/main:grid-cols-3">
          {search && (
            <>
              <Count label={t("search.impressions")} unit="impressions" pair={search.impressions} {...figure(read[0])} />
              <Count label={t("search.clicks")} unit="clicks" pair={search.clicks} {...figure(read[0])} />
              <Count label={t("search.ai")} unit="impressions" pair={search.ai} none={t("search.noAi")} {...figure(read[0])} />
            </>
          )}
          {analytics && (
            <>
              <Count label={t("analytics.ai")} unit="sessions" pair={analytics.ai} {...figure(read[1])} />
              <Count label={t("analytics.enquiries")} unit="enquiries" pair={analytics.enquiries} {...figure(read[1])} />
            </>
          )}
        </FigureRow>
        {analytics && <p className="max-w-2xl text-xs text-muted-foreground">{t("analytics.lowerBound")}</p>}
      </div>
    </Panel>
  );
}
