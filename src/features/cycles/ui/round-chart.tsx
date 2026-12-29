import { Panel } from "@/components/panel";
import { RateLine } from "@/components/rate-line";
import { dayIn } from "@/lib/days";
import type { History } from "@/lib/comparison";
import type { RivalChange } from "@/platform/db/rivals";
import { rivalText, rivalWhen, type RoundWords } from "./round-words";

const percent = (share: number) => share * 100;

/** One figure from point zero to today, with what happened on the way. Nothing before a second measurement: one point is no course. */
export function RoundChart({ history: { metric, points, zero, noise, events }, rivals = [], words, now = new Date() }: { history: History; /** What competitors changed before a fall that the page tells of. */ rivals?: RivalChange[]; words: RoundWords; now?: Date }) {
  if (points.length < 2) return null;
  const { t, format, timeZone } = words;
  const day = (at: Date) => dayIn(at, timeZone);
  const figure = t(`metrics.${metric}.name`);
  const title = t("rounds.chart.title", { figure });
  // The chart holds one measurement a day: the last one.
  const byDay = new Map(points.map((one) => [day(one.at), one]));
  const share = zero?.of ? zero.hits / zero.of : null;
  return (
    <Panel variant="plain" title={title} data-testid="round-chart">
      <RateLine
        label={title}
        unit="%"
        today={day(now)}
        emptyNote={t("rounds.chart.empty")}
        points={[...byDay].map(([date, { value, then, pairs, isApart }]) => {
          if (!value?.of) return { date, value: null, text: t("rounds.chart.gap") };
          const share = format.number(value.hits / value.of, { style: "percent", maximumFractionDigits: 0 });
          // Over a part of the pairs, what point zero had in the same ones belongs to the number.
          const isPart = !!then && !!pairs && (then.hits !== zero?.hits || then.of !== zero.of);
          const said = isPart || isApart ? t(isApart ? "rounds.chart.gapPart" : "rounds.chart.part", { share, ...value, shared: pairs!.shared, all: pairs!.of, thenHits: then!.hits, thenOf: then!.of }) : t("rounds.chart.point", { share, ...value });
          return { date, value: isApart ? null : percent(value.hits / value.of), text: said };
        })}
        reference={share === null ? undefined : { value: percent(share), label: t("rounds.chart.zero", zero!), noise: noise === null ? undefined : { low: percent(Math.max(0, share - noise)), high: percent(share + noise), label: t("rounds.chart.noise") } }}
        events={[...events.map((one) => ({
          date: day(one.at),
          label: one.kind === "round" ? t("rounds.chart.round", { number: one.number }) : one.kind === "change" ? t("rounds.chart.change", { count: one.count }) : t("rounds.chart.model", { platforms: format.list(one.platforms.map((platform) => t(`answers.platform.${platform as "chatgpt"}`))) }),
        })), ...rivals.map((one) => ({ date: day(new Date(one.at ?? one.to)), label: t("rounds.rivals.mark", { what: `${rivalText(one, words)}, ${rivalWhen(one, words)}` }) }))]}
      />
    </Panel>
  );
}
