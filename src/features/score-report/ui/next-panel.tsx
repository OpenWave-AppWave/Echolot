import { Check } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import type { RoundView } from "@/lib/comparison";
import { PanelName } from "@/platform/shell/calm";
import { Explain } from "@/platform/shell/explain";
import { evidenceOf } from "../evidence";
import { whyFirst } from "../queue";
import type { OpenTask } from "../read";
import { placeName, titleOf } from "./guide-text";
import { LINK, resultNow, roundTasks, taskPath } from "./site-result";

/** How a task left its round. */
export const CLOSED = { done: "success", dismissed: "neutral", gone: "neutral" } as const;

/** The next step beside the figures: the first open task with the one primary button of the page, the other current ones in a line each, and closed why it comes first. Nothing before point zero is scored. `planned`: what comes next when there is no task. `round`: the round with a task to do, whose tasks stay the same. `alerts`: what stands above them. `moves`: the figure a task should move. `road`: where the round is. `instead`: what stands in the place of "no task" when something else has to be done. */
export async function NextPanel({ siteId, planned, round, alerts, moves, road, instead }: { siteId: string; planned?: ReactNode; round?: RoundView | null; alerts?: ReactNode; moves?: (taskId: string, isShort: boolean) => ReactNode; road?: ReactNode; instead?: (calm: ReactNode) => ReactNode }) {
  const [t, format, { work, scored, timeZone }] = await Promise.all([getTranslations(), getFormatter(), resultNow(siteId)]);
  if (!work) return null;
  const tasks = round ? await roundTasks(siteId, round.tasks.map(({ id }) => id)) : work.now;
  const closed = new Map(round?.tasks.map((one) => [one.id, one.closed]));
  const first = tasks.find(({ id }) => !closed.get(id)) as OpenTask | undefined;
  const titles = tasks.map((one) => titleOf(one, t));
  const others = tasks.map((one, i) => ({ one, number: i + 1, closed: closed.get(one.id), title: titles[i] })).filter(({ one }) => one !== first);
  const isOther = ({ id }: { id: string }) => !tasks.some((one) => one.id === id && !closed.get(id));
  const [rest, waiting] = [[...work.now, ...work.rest].filter(isOther), work.waiting.filter(isOther)];
  const proof = first && evidenceOf(first.reasons);
  const why = first && whyFirst(first, (others.find((other) => !other.closed)?.one as OpenTask | undefined) ?? rest[0], work.stages);
  // The day of a number that the newest result did not measure again, as on the list of tasks.
  const old = proof && scored && new Date(proof.measuredAt) < scored.at ? format.dateTime(new Date(proof.measuredAt), { dateStyle: "medium", timeZone }) : null;
  const queue = (rest.length > 0 || waiting.length > 0) && (
    <p className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
      {rest.length > 0 && <Link href={`/sites/${siteId}/tasks`} className={LINK}>{t("score.more", { count: rest.length })}</Link>}
      {waiting.length > 0 && <Link href={`/sites/${siteId}/tasks?list=held`} className={LINK}>{t("score.heldCount", { count: waiting.length })}</Link>}
    </p>
  );
  const calm = (
    <>
      <EmptyState headingLevel={3} title={t("score.empty")} description={t("score.emptyHelp")} action={<Link href={`/sites/${siteId}/data`} className={LINK}>{t("score.watched")}</Link>} />
      {planned}
    </>
  );
  return (
    <Panel title={<PanelName>{t("score.now")}</PanelName>} data-testid="do-now">
      <div className="grid gap-5 text-sm">
        {first && alerts}
        {first ? (
          <div className="grid justify-items-start gap-3" data-testid="next-step">
            <div className="grid gap-1 [overflow-wrap:anywhere]">
              <h3 className="text-base font-medium">{titleOf(first, t)}</h3>
              <p className="text-text-secondary">{placeName(first, t)}</p>
              {moves?.(first.id, true)}
            </div>
            <Link href={taskPath(siteId, first.id)} className={buttonVariants()}>{t("addSite.openTask", { number: tasks.indexOf(first) + 1 })}</Link>
          </div>
        ) : (
          <div className="grid gap-3" data-testid="next-step">{instead ? instead(calm) : calm}</div>
        )}
        {others.length > 0 && (
          <ol className="grid gap-1">
            {others.map(({ one, number, closed, title }) => (
              <li key={one.id} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2 [overflow-wrap:anywhere]">
                {closed === "done" ? <Check role="img" aria-label={t("rounds.closed.done")} className="mt-1 size-4 text-text-secondary" /> : <span aria-hidden className="pt-0.5 text-muted-foreground tabular-nums">{number}</span>}
                <span>
                  <Link href={taskPath(siteId, one.id)} className={cn("inline-block min-h-6 py-0.5 underline-offset-4 hover:underline focus-visible:underline", closed && "text-text-secondary")}>
                    {title}
                    {/* The name alone does not say which page it is about. */}
                    {one.place !== "" && <span className="text-xs text-muted-foreground"> {placeName(one, t)}</span>}
                  </Link>
                  {closed && closed !== "done" && <span className="text-xs text-muted-foreground"> {t(`rounds.closed.${closed}`)}</span>}
                </span>
              </li>
            ))}
          </ol>
        )}
        {road}
        {first ? (
          <Explain label={t("overview.whyThis")}>
            {why && <p>{t(`score.whyFirst.${why.key}`, { name: "stage" in why ? t(`score.stage.${why.stage}`) : "", count: "count" in why ? why.count : 0 })}</p>}
            <p>{t(`tasks.matter.${first.matter}.why`)}</p>
            {proof && <p className="tabular-nums">{t(`tasks.proof.${proof.key}`, proof.values)}{old && <span className="text-xs text-muted-foreground"> ({old})</span>}</p>}
            <p>{t(`tasks.effort.${first.effort}`)}</p>
            {moves?.(first.id, false)}
            {round && <p>{t("rounds.fixed")}</p>}
            {queue}
          </Explain>
        ) : queue}
      </div>
    </Panel>
  );
}
