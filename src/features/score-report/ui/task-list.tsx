import { getFormatter, getTranslations } from "next-intl/server";
import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { SectionTabs } from "@/components/section-tabs";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { RoundView } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { evidenceOf } from "../evidence";
import type { Cause } from "../proposals";
import { closedTasks, type OpenTask, type TaskRow } from "../read";
import { placeName, type T, titleOf } from "./guide-text";
import { CLOSED } from "./next-panel";
import { resultNow, roundTasks, taskPath } from "./site-result";
import { StateText, withdrawalOf } from "./task-page";

const LISTS = ["queue", "held", "closed"] as const;
/** Rows on the page at once. */
const PAGE = 25;
const ASKED = z.object({ list: z.enum(LISTS).catch("queue"), page: z.coerce.number().int().min(1).catch(1) });

/** Every task of a site: what to do now, what comes later, what waits for the website, and what is closed. `nextStep`: what to go on with when there is no task to do. `round`: what stands first is its tasks, also the closed ones. */
export async function TaskList({ siteId, search, nextStep, round }: { siteId: string; search: Record<string, string | string[] | undefined>; nextStep: ReactNode; round?: RoundView | null }) {
  const { user } = await requireMember();
  const [t, format, { timeZone, scored, work }] = await Promise.all([getTranslations(), getFormatter(), resultNow(siteId)]);
  if (!work)
    return (
      <div className="grid w-full max-w-work min-w-0 gap-4" data-testid="tasks-before">
        <p className="max-w-[56ch] text-sm">{t("tasks.list.before")}</p>
        {nextStep}
      </div>
    );

  const { list, page: asked } = ASKED.parse(search);
  // What a member closed after the result of the round is in the lists below.
  const tasks: TaskRow[] = round ? await roundTasks(siteId, round.tasks.map(({ id }) => id)) : work.now;
  const closed = new Map(round?.tasks.map((one) => [one.id, one.closed]));
  const first = round && round.state !== "doing" ? undefined : tasks.find(({ id }) => !closed.get(id));
  const isOther = ({ id }: { id: string }) => !tasks.some((one) => one.id === id && !closed.get(id));
  const lists = { queue: [...work.now, ...work.rest].filter(isOther), held: work.waiting.filter(isOther), closed: await withoutQueryValues(closedTasks(siteId)) };
  const pages = Math.max(1, Math.ceil(lists[list].length / PAGE));
  const page = Math.min(asked, pages);
  const from = (page - 1) * PAGE;
  const cut = <Task,>(all: Task[]) => all.slice(from, from + PAGE);
  const address = (to: (typeof LISTS)[number], number = 1) => {
    const query = new URLSearchParams([...(to === "queue" ? [] : [["list", to]]), ...(number > 1 ? [["page", `${number}`]] : [])]).toString();
    return `/sites/${siteId}/tasks${query && `?${query}`}`;
  };
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  /** The day of a number that the newest result did not measure again. */
  const since = (measuredAt: string) => (scored && new Date(measuredAt) < scored.at ? format.dateTime(new Date(measuredAt), { dateStyle: "medium", timeZone }) : null);

  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {round && !first && nextStep}
      {tasks.length ? (
        <Panel title={round ? t("rounds.progress", { number: round.number, done: round.tasks.filter((one) => one.closed).length, of: tasks.length }) : t("tasks.list.now")} action={round && <Link href={`/sites/${siteId}/round`} className="inline-flex min-h-6 items-center text-sm underline underline-offset-4">{t("rounds.open")}</Link>} data-testid="tasks-now">
          <ol className="-mx-2 grid">
            {tasks.map((one, i) => <QueueRow key={one.id} siteId={siteId} task={one as OpenTask} number={i + 1} isNow={one === first} closed={closed.get(one.id)} since={since} t={t} />)}
          </ol>
          <details className="pt-2 text-sm">
            <summary className="w-fit cursor-pointer">{t("tasks.list.nowWhy")}</summary>
            <p className="max-w-[56ch] pt-1 text-text-secondary">{t("score.nowHelp")} {round && t("rounds.fixed")}</p>
          </details>
        </Panel>
      ) : (
        !round && nextStep
      )}
      <div className="grid min-w-0 gap-4" data-testid="tasks-list">
        <SectionTabs label={t("tasks.list.label")} current={address(list)} tabs={LISTS.map((one) => ({ href: address(one), label: t(`tasks.list.${one}`), count: lists[one].length }))} />
        {list === "closed" && scored?.recounted && (
          <details className="text-sm">
            <summary className="w-fit cursor-pointer">{t("tasks.list.recounted", { when: day(scored.recounted) })}</summary>
            <p className="max-w-[56ch] pt-1 text-text-secondary">{t("score.recounted", { when: day(scored.recounted) })}</p>
          </details>
        )}
        {!lists[list].length ? (
          <EmptyState compact title={t(`tasks.list.empty.${list}`)} description={t(`tasks.list.emptyHelp.${list}`)} />
        ) : list === "queue" ? (
          <ol className="-mx-2 grid">
            {cut(lists.queue).map((one, i) => <QueueRow key={one.id} siteId={siteId} task={one} number={(round ? 0 : work.now.length) + from + i + 1} since={since} t={t} />)}
          </ol>
        ) : list === "held" ? (
          <>
            <p className="max-w-[56ch] text-sm">{t("tasks.list.heldWhy")}</p>
            <ul className="-mx-2 grid">
              {cut(lists.held).map((one) => <QueueRow key={one.id} siteId={siteId} task={one} since={since} t={t} />)}
            </ul>
          </>
        ) : (
          <ul className="-mx-2 grid">
            {cut(lists.closed).map(({ task, decisions, at }) => {
              const withdrawal = withdrawalOf({ task, decisions });
              const state = withdrawal ? t("tasks.kind.withdrawn") : task.goneAt ? t("tasks.list.gone") : t(`tasks.state.${task.state}`);
              return (
                <li key={task.id} className={cn(ROW, "lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)_16rem]")}>
                  <Link href={taskPath(siteId, task.id)} className={NAME}>{titleOf(task, t)}</Link>
                  <span className="min-w-0 text-muted-foreground lg:truncate">{placeName(task, t)}</span>
                  {/* The badge says that it was withdrawn, so the row says only why. */}
                  <div className="min-w-0 text-text-secondary lg:[&>p]:truncate">{withdrawal?.reason ? <p>{t(`tasks.withdrawnWhy.${withdrawal.reason as Cause}`)}</p> : <StateText now={{ task, decisions }} userId={user.id} t={t} />}</div>
                  <p className="flex flex-wrap items-center gap-x-3 lg:justify-end">
                    {at && <span className="text-xs text-muted-foreground">{day(at)}</span>}
                    <Badge variant="neutral">{state}</Badge>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        {pages > 1 && (
          <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 text-sm">
            {page > 1 && <Link href={address(list, page - 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.previous")}</Link>}
            <span>{t("costs.pageOf", { page, pages })}</span>
            {page < pages && <Link href={address(list, page + 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.next")}</Link>}
          </nav>
        )}
      </div>
    </div>
  );
}

/** One line on a wide screen; what is cut there stands whole on the page of the task. */
const ROW = "relative grid min-w-0 gap-x-4 gap-y-1 px-2 py-2.5 text-sm [overflow-wrap:anywhere] hover:bg-accent lg:items-baseline";
const NAME = "min-w-0 font-medium outline-offset-2 after:absolute after:inset-0";

/** A task that is not closed. `number`: its place in the queue, for one that is in it. `isNow`: the one to begin with. `closed`: how it left the round it stands in. */
function QueueRow({ siteId, task, number, isNow, closed, since, t }: { siteId: string; task: OpenTask; number?: number; isNow?: boolean; closed?: keyof typeof CLOSED | null; since: (measuredAt: string) => string | null; t: T }) {
  const proof = evidenceOf(task.reasons);
  const old = proof && since(proof.measuredAt);
  return (
    <li className={cn(ROW, "lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)_9rem]", number && "pl-10")}>
      {number && <span aria-hidden className="absolute top-2.5 left-2 text-muted-foreground tabular-nums">{number}</span>}
      <p className="flex min-w-0 flex-wrap items-center gap-x-3">
        <Link href={taskPath(siteId, task.id)} className={NAME}>{titleOf(task, t)}</Link>
        {task.state === "accepted" && <Badge variant="neutral">{t("tasks.state.accepted")}</Badge>}
      </p>
      <span className="min-w-0 text-muted-foreground lg:truncate">{placeName(task, t)}</span>
      <span className="min-w-0 tabular-nums empty:hidden lg:empty:block">{proof && t(`tasks.proof.${proof.key}`, proof.values)}{old && <span className="text-xs text-muted-foreground"> ({old})</span>}</span>
      <span className="lg:justify-self-end">{closed ? <Badge variant={CLOSED[closed]}>{t(`rounds.closed.${closed}`)}</Badge> : isNow ? <Badge variant="info">{t("tasks.list.now")}</Badge> : <span className="text-xs text-muted-foreground">{t(`tasks.effort.${task.effort}`)}</span>}</span>
    </li>
  );
}
