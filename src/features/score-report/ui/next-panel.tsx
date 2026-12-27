import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import type { RoundView } from "@/lib/comparison";
import { evidenceOf } from "../evidence";
import { whyFirst } from "../queue";
import { placeName, titleOf } from "./guide-text";
import { LINK, resultNow, taskPath } from "./site-result";

/** The next step beside the figures: the first task with the one primary button of the page, the other current ones and what waits. Nothing before point zero is scored. `planned`: what comes next when there is no task. `round`: the round these tasks belong to. `alerts`: what stands above them. */
export async function NextPanel({ siteId, planned, alerts }: { siteId: string; planned?: ReactNode; round?: RoundView | null; alerts?: ReactNode }) {
  const [t, format, { work, scored, timeZone }] = await Promise.all([getTranslations(), getFormatter(), resultNow(siteId)]);
  if (!work) return null;
  const { now: [first, ...others], rest, waiting } = work;
  const proof = first && evidenceOf(first.reasons);
  const why = first && whyFirst(first, others[0] ?? rest[0], work.stages);
  // The day of a number that the newest result did not measure again, as on the list of tasks.
  const old = proof && scored && new Date(proof.measuredAt) < scored.at ? format.dateTime(new Date(proof.measuredAt), { dateStyle: "medium", timeZone }) : null;
  return (
    <Panel title={t("score.now")} data-testid="do-now">
      <div className="grid gap-5 text-sm">
        {alerts}
        {first ? (
          <div className="grid justify-items-start gap-3" data-testid="next-step">
            <div className="grid gap-1 [overflow-wrap:anywhere]">
              <h3 className="text-base font-medium">{t("addSite.stepTask", { number: 1, of: work.now.length, title: titleOf(first, t) })}</h3>
              {proof && <p className="tabular-nums">{t(`tasks.proof.${proof.key}`, proof.values)}{old && <span className="text-xs text-muted-foreground"> ({old})</span>}</p>}
              <p className="text-text-secondary">{placeName(first, t)}</p>
              <p className="text-xs text-muted-foreground">{t(`tasks.effort.${first.effort}`)}</p>
            </div>
            <Link href={taskPath(siteId, first.id)} className={buttonVariants()}>{t("addSite.openTask", { number: 1 })}</Link>
            <details>
              <summary className="w-fit cursor-pointer">{t("score.whyTask")}</summary>
              <div className="grid gap-1 pt-1 text-text-secondary">
                {why && <p>{t(`score.whyFirst.${why.key}`, { name: "stage" in why ? t(`score.stage.${why.stage}`) : "", count: "count" in why ? why.count : 0 })}</p>}
                <p>{t(`tasks.matter.${first.matter}.why`)}</p>
              </div>
            </details>
          </div>
        ) : (
          <div className="grid gap-3" data-testid="next-step">
            <EmptyState headingLevel={3} title={t("score.empty")} description={t("score.emptyHelp")} action={<Link href={`/sites/${siteId}/data`} className={LINK}>{t("score.watched")}</Link>} />
            {planned}
          </div>
        )}
        {others.length > 0 && (
          <ol start={2} className="grid gap-3">
            {others.map((one, i) => (
              <li key={one.id} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2">
                <span aria-hidden className="text-muted-foreground tabular-nums">{i + 2}</span>
                <div className="grid [overflow-wrap:anywhere]">
                  <Link href={taskPath(siteId, one.id)} className="underline underline-offset-4">{titleOf(one, t)}</Link>
                  <span className="text-xs text-muted-foreground">{placeName(one, t)} · {t(`tasks.effort.${one.effort}`)}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
        {(rest.length > 0 || waiting.length > 0) && (
          <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
            {rest.length > 0 && <Link href={`/sites/${siteId}/tasks`} className={LINK}>{t("score.more", { count: rest.length })}</Link>}
            {waiting.length > 0 && <Link href={`/sites/${siteId}/tasks?list=held`} className={LINK}>{t("score.heldCount", { count: waiting.length })}</Link>}
          </p>
        )}
      </div>
    </Panel>
  );
}
