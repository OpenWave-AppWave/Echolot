import { Panel } from "@/components/panel";
import { RateLine } from "@/components/rate-line";
import { dayIn } from "@/lib/days";
import type { History } from "@/lib/comparison";
import type { RoundWords } from "./round-words";

const percent = (share: number) => share * 100;

/** One figure from point zero to today, with what happened on the way. Nothing before a second measurement: one point is no course. */
export function RoundChart({ history: { metric, points, zero, noise, events }, words: { t, format, timeZone }, now = new Date() }: { history: History; words: RoundWords; now?: Date }) {
  if (points.length < 2) return null;
  const day = (at: Date) => dayIn(at, timeZone);
  const figure = t(`metrics.${metric}.name`);
  const title = t("rounds.chart.title", { figure });
  // The chart holds one measurement a day: the last one.
  const byDay = new Map(points.map((one) => [day(one.at), one.value]));
  const share = zero?.of ? zero.hits / zero.of : null;
  return (
    <Panel variant="plain" title={title} data-testid="round-chart">
      <RateLine
        label={title}
        unit="%"
        today={day(now)}
        emptyNote={t("rounds.chart.empty")}
        points={[...byDay].map(([date, value]) => (value?.of ? { date, value: percent(value.hits / value.of), text: t("rounds.chart.point", { share: format.number(value.hits / value.of, { style: "percent", maximumFractionDigits: 0 }), ...value }) } : { date, value: null, text: t("rounds.chart.gap") }))}
        reference={share === null ? undefined : { value: percent(share), label: t("rounds.chart.zero", zero!), noise: noise === null ? undefined : { low: percent(Math.max(0, share - noise)), high: percent(share + noise), label: t("rounds.chart.noise") } }}
        events={events.map((one) => ({
          date: day(one.at),
          label: one.kind === "round" ? t("rounds.chart.round", { number: one.number }) : one.kind === "change" ? t("rounds.chart.change", { count: one.count }) : t("rounds.chart.model", { platforms: format.list(one.platforms.map((platform) => t(`answers.platform.${platform as "chatgpt"}`))) }),
        }))}
      />
    </Panel>
  );
}
