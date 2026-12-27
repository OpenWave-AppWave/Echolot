import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { RoundView } from "@/lib/comparison";
import { evidenceOf } from "../evidence";
import { whyFirst } from "../queue";
import type { OpenTask } from "../read";
import { placeName, titleOf } from "./guide-text";
import { LINK, resultNow, roundTasks, taskPath } from "./site-result";

/** How a task left its round. */
export const CLOSED = { done: "success", dismissed: "neutral", gone: "neutral" } as const;

/** The next step beside the figures: the first open task with the one primary button of the page, the other current ones and what waits. Nothing before point zero is scored. `planned`: what comes next when there is no task. `round`: the round with a task to do, whose tasks stay the same. `alerts`: what stands above them. `moves`: the figure a task should move. `road`: where the round is. */
export async function NextPanel({ siteId, planned, round, alerts, moves, road }: { siteId: string; planned?: ReactNode; round?: RoundView | null; alerts?: ReactNode; moves?: (taskId: string, isShort: boolean) => ReactNode; road?: ReactNode }) {
  const [t, format, { work, scored, timeZone }] = await Promise.all([getTranslations(), getFormatter(), resultNow(siteId)]);
  if (!work) return null;
  const tasks = round ? await roundTasks(siteId, round.tasks.map(({ id }) => id)) : work.now;
  const closed = new Map(round?.tasks.map((one) => [one.id, one.closed]));
  const first = tasks.find(({ id }) => !closed.get(id)) as OpenTask | undefined;
  const others = tasks.map((one, i) => ({ one, number: i + 1, closed: closed.get(one.id) })).filter(({ one }) => one !== first);
  const isOther = ({ id }: { id: string }) => !tasks.some((one) => one.id === id && !closed.get(id));
  const [rest, waiting] = [[...work.now, ...work.rest].filter(isOther), work.waiting.filter(isOther)];
  const number = first ? tasks.indexOf(first) + 1 : 0;
  const proof = first && evidenceOf(first.reasons);
  const why = first && whyFirst(first, (others.find((other) => !other.closed)?.one as OpenTask | undefined) ?? rest[0], work.stages);
  // The day of a number that the newest result did not measure again, as on the list of tasks.
  const old = proof && scored && new Date(proof.measuredAt) < scored.at ? format.dateTime(new Date(proof.measuredAt), { dateStyle: "medium", timeZone }) : null;
  return (
    <Panel title={t("score.now")} data-testid="do-now">
      <div className="grid gap-5 text-sm">
        {alerts}
        {first ? (
          <div className="grid justify-items-start gap-3" data-testid="next-step">
            <div className="grid gap-1 [overflow-wrap:anywhere]">
              <h3 className="text-base font-medium">{round ? t("rounds.step", { number: round.number, task: number, of: tasks.length, title: titleOf(first, t) }) : t("addSite.stepTask", { number, of: tasks.length, title: titleOf(first, t) })}</h3>
              {proof && <p className="tabular-nums">{t(`tasks.proof.${proof.key}`, proof.values)}{old && <span className="text-xs text-muted-foreground"> ({old})</span>}</p>}
              <p className="text-text-secondary">{placeName(first, t)}</p>
              <p className="text-xs text-muted-foreground">{t(`tasks.effort.${first.effort}`)}</p>
            </div>
            {moves?.(first.id, false)}
            <Link href={taskPath(siteId, first.id)} className={buttonVariants()}>{t("addSite.openTask", { number })}</Link>
            <details>
              <summary className="w-fit cursor-pointer">{t("score.whyTask")}</summary>
              <div className="grid gap-1 pt-1 text-text-secondary">
                {why && <p>{t(`score.whyFirst.${why.key}`, { name: "stage" in why ? t(`score.stage.${why.stage}`) : "", count: "count" in why ? why.count : 0 })}</p>}
                <p>{t(`tasks.matter.${first.matter}.why`)}</p>
                {round && <p>{t("rounds.fixed")}</p>}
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
          <ol className="grid gap-3">
            {others.map(({ one, number, closed }) => (
              <li key={one.id} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2">
                <span aria-hidden className="text-muted-foreground tabular-nums">{number}</span>
                <div className="grid justify-items-start [overflow-wrap:anywhere]">
                  <Link href={taskPath(siteId, one.id)} className="underline underline-offset-4">{titleOf(one, t)}</Link>
                  {closed ? <Badge variant={CLOSED[closed]}>{t(`rounds.closed.${closed}`)}</Badge> : <span className="text-xs text-muted-foreground">{placeName(one, t)} · {t(`tasks.effort.${one.effort}`)}</span>}
                  {!closed && moves?.(one.id, true)}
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
        {road}
      </div>
    </Panel>
  );
}
