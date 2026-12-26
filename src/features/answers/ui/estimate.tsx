import { useTranslations } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { money } from "@/lib/metrics";
import { withoutQueryValues } from "@/platform/db/client";
import { estimateOf, type Of, readsAnswers } from "../analysis/estimate";

/** What a run will cost before it starts, for the dialog that starts it. Null for a kind that reads no answers. */
export const estimateFor = (of: Of) => (readsAnswers(of.kind) ? <ReadingEstimate {...of} /> : null);

/** The page does not wait for it: the prices may have to be read first. */
export function ReadingEstimate(of: Of) {
  return <Suspense fallback={<Waiting />}><Estimated {...of} /></Suspense>;
}
const Waiting = () => <span className="block pt-3">{useTranslations("estimate")("counting")}</span>;

async function Estimated(of: Of) {
  const [t, format, estimate] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(estimateOf(of))]);
  const usd = estimate?.usd ?? null;
  // Two digits: a third one would say more than an estimate knows.
  const cost = usd !== null && money(format, Number(usd.toPrecision(2)));
  const isRead = of.kind !== "cycle";
  return (
    <span className="block pt-3" data-testid="estimate">
      {t("metrics.reading_estimate.name")}: {cost ? <>{isRead ? t("estimate.about", { cost, count: estimate!.answers }) : t("estimate.sorting", { cost })} {t(estimate!.isGuess ? "estimate.guess" : "estimate.measured")} {usd! > estimate!.limit ? <strong className="font-medium text-foreground">{t("estimate.above", { limit: money(format, estimate!.limit) })}</strong> : isRead && t("estimate.within", { limit: money(format, estimate!.limit) })}</> : t(estimate ? "estimate.unknown" : "estimate.nothing")}
    </span>
  );
}
