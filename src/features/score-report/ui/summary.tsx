import Link from "next/link";
import type { ReactNode } from "react";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import type { StagePoints } from "../rubric";
import type { Summary as Data } from "../summary";
import type { TaskRow } from "../read";
import { type Format, placeName, type T, titleOf } from "./guide-text";
import { bottleneckText, toHeld } from "./site-result";

/** The result in three sentences: what assistants say of the firm, what stops the website, what to do first. */
export function Summary({ siteId, summary: { said: { buying, quote, counted, isNamed, leftOut }, first, waiting }, stages, language, more, t, format }: { siteId: string; summary: Data<TaskRow>; stages: StagePoints[]; language: string | null; /** What stands under the sentences. */ more?: ReactNode; t: T; format: Format }) {
  const said = [
    ...(buying.state === "known" ? [t("report.recommended", buying.recommended), t("report.named", buying.named)] : [buying.state === "few" ? t("report.tooFew", { of: buying.of }) : t("report.notRecommended")]),
    quote ? t("report.quoted", { platform: t(`answers.platform.${quote.platform}`) }) : !counted ? t("report.nothingCounted") : t(isNamed ? "report.noQuote" : "report.nobodyNames", { count: counted }),
  ].join(" ");
  const missing = leftOut.map(({ why, count }) => t(`analysis.cell.${why}`, { count })).join("; ");
  return (
    <Panel variant="plain" title={t("report.summary")} data-testid="summary">
      <div className="grid max-w-2xl gap-5 text-sm">
        <div className="grid gap-3">
          <p>{said}</p>
          {quote && (
            <figure className="grid gap-2 border-l border-border pl-4">
              <blockquote lang={language ?? undefined} className="[overflow-wrap:anywhere]">{t("analysis.quoted", { quote: quote.text })}</blockquote>
              <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {quote.verdict && <Badge variant={quote.verdict === "stale" ? "warning" : "danger"}>{t(`analysis.choices.${quote.verdict}`)}</Badge>}
                {quote.known && <span className="text-text-secondary">{t("analysis.registerSays", { value: quote.known })}</span>}
                <Link href={`/sites/${siteId}/ai/answers?answer=${quote.answerId}`} className="inline-flex min-h-6 items-center underline underline-offset-4">{t(quote.isCut ? "report.cutQuote" : "analysis.wholeAnswer")}</Link>
              </figcaption>
            </figure>
          )}
          {missing && <p className="text-text-secondary">{t("report.leftOut", { list: missing })}</p>}
        </div>
        <p data-testid="bottleneck">{bottleneckText(stages, t, format)}</p>
        <p className="[overflow-wrap:anywhere]">
          {!first ? waiting ? t.rich("score.shut", { count: waiting, link: toHeld(siteId) }) : t("report.noTask") : <>{t("report.first", { title: titleOf(first.task, t), place: placeName(first.task, t) })} {first.lifts && t("report.lifts", { ...first.lifts, name: t(`score.stage.${first.lifts.stage}`) })}</>}
        </p>
        {more}
      </div>
    </Panel>
  );
}
