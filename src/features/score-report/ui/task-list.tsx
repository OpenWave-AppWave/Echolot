import { getFormatter, getTranslations } from "next-intl/server";
import { cn } from "cn";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { SectionTabs } from "@/components/section-tabs";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { RoundView } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { ShareBar, WhereFrom } from "@/platform/shell/calm";
import { stageOf } from "@/features/site-audit";
import { evidenceOf } from "../evidence";
import { groupsOf, type TaskGroup } from "../groups";
import type { Cause } from "../proposals";
import { closedTasks, type OpenTask, type TaskRow } from "../read";
import { placeName, type T, titleOf } from "./guide-text";
import { CLOSED } from "./next-panel";
import { LINK, resultNow, roundTasks, taskPath } from "./site-result";
import { StateText, withdrawalOf } from "./task-page";

const LISTS = ["queue", "held", "closed"] as const;
type List = (typeof LISTS)[number];
/** Rows on the page at once. */
const PAGE = 25;
/** Tasks of one kind that open in its row; the rest stands on a page of its own. */
const IN_ROW = 10;
const ASKED = z.object({ list: z.enum(LISTS).catch("queue"), page: z.coerce.number().int().min(1).catch(1), kind: z.string().optional().catch(undefined), guess: z.literal("1").optional().catch(undefined) });

/** What a site has to do: how much of it, the tasks of now, then what comes later and what waits by its kind, and what is closed. `nextStep`: what to go on with when there is no task to do. `round`: what stands first is its tasks, also the closed ones. */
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

  const { list, page: asked, kind, guess } = ASKED.parse(search);
  const stage = stageOf(search);
  const inStage = (one: { stage: number | null }) => !stage || one.stage === stage;
  // What a member closed after the result of the round is in the lists below.
  const tasks: TaskRow[] = round ? await roundTasks(siteId, round.tasks.map(({ id }) => id)) : work.now;
  const closed = new Map(round?.tasks.map((one) => [one.id, one.closed]));
  const first = round && round.state !== "doing" ? undefined : tasks.find(({ id }) => !closed.get(id));
  const isOther = ({ id }: { id: string }) => !tasks.some((one) => one.id === id && !closed.get(id));
  const queue = [...work.now, ...work.rest].filter(isOther);
  // Counted before anything is left out: a filter changes no place in the queue.
  const numbers = new Map(queue.map(({ id }, i) => [id, tasks.length + i + 1]));
  const allClosed = await withoutQueryValues(closedTasks(siteId));
  const now = tasks.filter(inStage);
  const lists = { queue: queue.filter(inStage), held: work.waiting.filter(isOther).filter(inStage), closed: allClosed.filter(({ task }) => inStage(task)) };
  const isNoneHere = !!stage && ![now, ...Object.values(lists)].some(({ length }) => length);

  const groups = list === "closed" ? [] : groupsOf(lists[list], ({ id }) => numbers.get(id));
  // One that nothing belongs to, or that is spelled wrongly, is as if it was not asked for.
  const one = groups.find((group) => group.matter === kind && group.isGuess === !!guess);
  const count = one ? one.tasks.length : list === "closed" ? lists.closed.length : groups.length;
  const pages = Math.max(1, Math.ceil(count / PAGE));
  const page = Math.min(asked, pages);
  const cut = <Row,>(all: Row[]) => all.slice((page - 1) * PAGE, page * PAGE);
  const address = (to: List, { at = 1, group, of = stage }: { at?: number; group?: TaskGroup<OpenTask>; of?: typeof stage } = {}) => {
    const query = new URLSearchParams([...(to === "queue" ? [] : [["list", to]]), ...(of ? [["stage", `${of}`]] : []), ...(group ? [["kind", group.matter]] : []), ...(group?.isGuess ? [["guess", "1"]] : []), ...(at > 1 ? [["page", `${at}`]] : [])]).toString();
    return `/sites/${siteId}/tasks${query && `?${query}`}`;
  };
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  // The columns fit what the rows of the page hold.
  const hasProof = groups.some((group) => (!one || group === one) && group.tasks.some(({ reasons }) => evidenceOf(reasons)));
  const hasEffort = !!one && one.effort[0] !== one.effort[1];
  /** The day of a number that the newest result did not measure again. */
  const since = (measuredAt: string) => (scored && new Date(measuredAt) < scored.at ? format.dateTime(new Date(measuredAt), { dateStyle: "medium", timeZone }) : null);

  // The figures count the whole website, whatever the lists leave out.
  const open = [...work.now, ...work.rest];
  const done = allClosed.filter(({ task }) => task.state === "done").length;
  const figures = [["done", done, "closed", "tasks_done"], ["todo", open.length, "queue", "tasks_open"], ["held", work.waiting.length, "held", "tasks_held"]] as const;

  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      <div className="grid gap-5">
        <h2 className="max-w-3xl text-2xl font-normal text-balance" data-testid="conclusion">{open.length ? t("tasks.group.said", { tasks: open.length, kinds: groupsOf(open).length }) : t("tasks.group.none")}</h2>
        <div className="grid gap-1.5" data-testid="tasks-figures">
          <FigureRow primary>
            {figures.map(([key, value, to]) => (
              <Figure
                key={key}
                size="lg"
                label={t(`tasks.group.${key}`)}
                value={<Link href={`${address(to, { of: null })}#tasks-list`} aria-label={`${t(`tasks.group.${key}`)}: ${format.number(value)}`} className="inline-block min-h-6 underline-offset-4 hover:underline focus-visible:underline">{format.number(value)}</Link>}
              />
            ))}
          </FigureRow>
          {/* Neutral: a task may be closed on a person's word, and green means something that was measured. */}
          <ShareBar value={done} of={done + open.length} />
          {done + open.length > 0 && <p className="text-xs text-muted-foreground">{t("tasks.group.progress", { done, of: done + open.length })}</p>}
        </div>
      </div>
      {round && !first && nextStep}
      {stage && (
        <p className="flex flex-wrap items-center gap-x-4 text-sm" data-testid="tasks-stage">
          <span className="font-medium">{t("tasks.group.stage", { stage, name: t(`score.stage.${stage}`) })}</span>
          <Link href={address(list, { of: null })} className={LINK}>{t("tasks.group.clear")}</Link>
        </p>
      )}
      {/* Who asked for one kind of issue sees that kind first. */}
      {now.length > 0 && !one && (
        <Panel title={round ? t("rounds.progress", { number: round.number, done: round.tasks.filter((one) => one.closed).length, of: tasks.length }) : t("tasks.list.now")} action={round && <Link href={`/sites/${siteId}/round`} className="inline-flex min-h-6 items-center text-sm underline underline-offset-4">{t("rounds.open")}</Link>} data-testid="tasks-now">
          <ol className="-mx-2 grid">
            {now.map((one) => <QueueRow key={one.id} siteId={siteId} task={one as OpenTask} number={tasks.indexOf(one) + 1} closed={closed.get(one.id)} effort={[one.effort, one.effort]} hasProof since={since} t={t} />)}
          </ol>
          {first && now.includes(first) && <Link href={taskPath(siteId, first.id)} className={buttonVariants({ className: "mt-3" })}>{t("addSite.openTask", { number: tasks.indexOf(first) + 1 })}</Link>}
        </Panel>
      )}
      {!tasks.length && !round && nextStep}
      {isNoneHere ? (
        <p className="text-sm">{t("tasks.group.noStage")}</p>
      ) : (
        <div id="tasks-list" className="grid min-w-0 scroll-mt-4 gap-4" data-testid="tasks-list">
          {one ? (
            <div className="grid justify-items-start gap-1">
              <Link href={`${address(list)}#tasks-list`} className={cn(LINK, "text-sm")}>{t("tasks.group.back")}</Link>
              <h2 className="text-base font-medium [overflow-wrap:anywhere]">{titleOf(one, t, one.tasks.length > 1)}</h2>
              <p className="text-xs text-muted-foreground">{t(`tasks.group.${one.unit}`, { count: one.tasks.length })}{!hasEffort && `, ${effortText(one.effort, t)}`}</p>
            </div>
          ) : (
            <SectionTabs label={t("tasks.list.label")} current={address(list)} tabs={LISTS.map((one) => ({ href: address(one), label: t(`tasks.list.${one}`), count: lists[one].length }))} />
          )}
          {!lists[list].length ? (
            // "Nothing waits" would not be true of the other stages.
            stage ? <p className="py-2 text-sm text-text-secondary">{t("tasks.group.noStageList")}</p> : <EmptyState compact title={t(`tasks.list.empty.${list}`)} description={t(`tasks.list.emptyHelp.${list}`)} />
          ) : list === "closed" ? (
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
          ) : (
            <div className="min-w-0">
              <div aria-hidden className={cn("-mx-2 hidden gap-x-4 border-b border-foreground px-2 pb-2 pl-10 text-xs text-muted-foreground lg:grid", columns(hasProof))}>
                <span>{t(one ? "tasks.where" : "tasks.group.matter")}</span>
                <span>{!one && t("tasks.group.places")}</span>
                {hasProof && <span>{t("tasks.group.proof")}</span>}
                <span className="text-right">{(!one || hasEffort) && t("tasks.group.effort")}</span>
              </div>
              <ul className="-mx-2 grid divide-y divide-border">
                {one
                  ? cut(one.tasks).map((task) => <MemberRow key={task.id} siteId={siteId} task={task} number={numbers.get(task.id)} hasEffort={hasEffort} hasProof={hasProof} since={since} t={t} />)
                  : cut(groups).map((group) =>
                      group.tasks.length === 1
                        ? <QueueRow key={group.key} siteId={siteId} task={group.tasks[0]} number={group.queue?.[0]} effort={group.effort} isInTable hasProof={hasProof} since={since} t={t} />
                        : <GroupRow key={group.key} siteId={siteId} group={group} numbers={numbers} all={`${address(list, { group })}#tasks-list`} hasProof={hasProof} since={since} t={t} />)}
              </ul>
            </div>
          )}
          {pages > 1 && (
            <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 text-sm">
              {page > 1 && <Link href={address(list, { at: page - 1, group: one })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.previous")}</Link>}
              <span>{t("costs.pageOf", { page, pages })}</span>
              {page < pages && <Link href={address(list, { at: page + 1, group: one })} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("tasks.list.next")}</Link>}
            </nav>
          )}
        </div>
      )}
      <WhereFrom>
        <Facts items={figures.map(([key, , , metric]) => ({ key, label: t(`metrics.${metric}.name`), value: t(`metrics.${metric}.what`), wide: true }))} />
        <p>{t("score.nowHelp")} {round && t("rounds.fixed")}</p>
        {work.waiting.length > 0 && <p>{t("tasks.list.heldWhy")}</p>}
        {scored?.recounted && <p>{t("score.recounted", { when: day(scored.recounted) })}</p>}
      </WhereFrom>
    </div>
  );
}

/** One line on a wide screen; what is cut there stands whole on the page of the task. */
const ROW = "relative grid min-w-0 gap-x-4 gap-y-1 px-2 py-2.5 text-sm [overflow-wrap:anywhere] hover:bg-accent lg:items-baseline";
const NAME = "min-w-0 font-medium outline-offset-2 after:absolute after:inset-0";

/** `hasProof`: a row of the page has something that was measured, so there is a column for it. */
const columns = (hasProof: boolean) => (hasProof ? "lg:grid-cols-[minmax(0,5fr)_minmax(0,3fr)_minmax(0,4fr)_9rem]" : "lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)_9rem]");

type Since = (measuredAt: string) => string | null;

/** What was measured for this very task, with the day of a number that is older than the result. */
function Proof({ task, since, isFirst, t }: { task: OpenTask; since: Since; /** It speaks for a whole group. */ isFirst?: boolean; t: T }) {
  const proof = evidenceOf(task.reasons);
  const old = proof && since(proof.measuredAt);
  const said = proof && t(`tasks.proof.${proof.key}`, proof.values);
  return <span className="min-w-0 tabular-nums empty:hidden lg:empty:block">{said && (isFirst ? t("tasks.group.first", { proof: said }) : said)}{old && <span className="text-xs text-muted-foreground"> ({old})</span>}</span>;
}

type Range = TaskGroup<OpenTask>["effort"];
const rangeText = ([least, most]: Range, t: T) => (least === most ? t(`tasks.group.short.${least}`) : t("tasks.group.range", { least: t(`tasks.group.short.${least}`), most: t(`tasks.group.short.${most}`) }));
const effortText = (effort: Range, t: T) => t("tasks.group.effortIs", { effort: rangeText(effort, t) });
/** The effort at the end of a wide row, in one word where the column has a name. On a narrow screen it stands beside the place. */
function Effort({ effort, isInTable, t }: { effort: Range; isInTable?: boolean; t: T }) {
  return <span className="hidden text-xs text-muted-foreground lg:block lg:justify-self-end">{isInTable && <span className="sr-only">{t("tasks.group.effort")}: </span>}{isInTable ? rangeText(effort, t) : effortText(effort, t)}</span>;
}
const Beside = ({ effort, t }: { effort: Range; t: T }) => <span className="lg:hidden">, {effortText(effort, t)}</span>;

/** A task that is not closed. `number`: its place in the queue, for one that is in it. `closed`: how it left the round it stands in. `isInTable`: the columns have names. */
function QueueRow({ siteId, task, number, closed, effort, isInTable, hasProof, since, t }: { siteId: string; task: OpenTask; number?: number; closed?: keyof typeof CLOSED | null; effort: Range; isInTable?: boolean; hasProof: boolean; since: Since; t: T }) {
  return (
    <li className={cn(ROW, columns(hasProof), "pl-10")}>
      {number && <span className="absolute top-2.5 left-2 text-muted-foreground tabular-nums">{number}</span>}
      <p className="flex min-w-0 flex-wrap items-center gap-x-3">
        <Link href={taskPath(siteId, task.id)} className={NAME}>{titleOf(task, t)}</Link>
        {task.state === "accepted" && <Badge variant="neutral">{t("tasks.state.accepted")}</Badge>}
      </p>
      <span className="min-w-0 text-muted-foreground lg:truncate">{placeName(task, t)}{!closed && <Beside effort={effort} t={t} />}</span>
      {hasProof && <Proof task={task} since={since} t={t} />}
      {closed ? <span className="lg:justify-self-end"><Badge variant={CLOSED[closed]}>{t(`rounds.closed.${closed}`)}</Badge></span> : <Effort effort={effort} isInTable={isInTable} t={t} />}
    </li>
  );
}

/** Several tasks of one kind as one row, which opens into them. `all`: where every one of them stands. */
function GroupRow({ siteId, group, numbers, all, hasProof, since, t }: { siteId: string; group: TaskGroup<OpenTask>; numbers: Map<string, number>; all: string; hasProof: boolean; since: Since; t: T }) {
  const { tasks, unit, queue } = group;
  return (
    <li>
      <details className="group">
        <summary className={cn(ROW, columns(hasProof), "cursor-pointer list-none pl-10 focus-visible:-outline-offset-2 [&::-webkit-details-marker]:hidden")}>
          <ChevronRight aria-hidden className="absolute top-3 left-2 size-4 text-muted-foreground group-open:rotate-90" />
          <span className="min-w-0">
            <span className="block font-medium">{titleOf(group, t, true)}</span>
            {/* Where they stand in the queue matters once somebody looks into them. */}
            {queue && <span className="hidden text-xs text-muted-foreground tabular-nums group-open:block">{t("tasks.group.queue", { from: queue[0], to: queue[1] })}</span>}
          </span>
          <span className="min-w-0 text-muted-foreground tabular-nums">{t(`tasks.group.${unit}`, { count: tasks.length })}<Beside effort={group.effort} t={t} /></span>
          {hasProof && <Proof task={tasks[0]} since={since} isFirst t={t} />}
          <Effort effort={group.effort} isInTable t={t} />
        </summary>
        <ul className="grid pb-3">
          {tasks.slice(0, IN_ROW).map((task) => <MemberRow key={task.id} siteId={siteId} task={task} number={numbers.get(task.id)} hasEffort={group.effort[0] !== group.effort[1]} hasProof={hasProof} since={since} t={t} />)}
        </ul>
        {tasks.length > IN_ROW && <Link href={all} className={cn(LINK, "mb-3 ml-10 text-sm")}>{t("tasks.group.all", { count: tasks.length })}<span className="sr-only">: {titleOf(group, t, true)}</span></Link>}
      </details>
    </li>
  );
}

/** One task under the name of its kind: only what sets it apart. `hasEffort`: its kind does not say it already. */
function MemberRow({ siteId, task, number, hasEffort, hasProof, since, t }: { siteId: string; task: OpenTask; number?: number; hasEffort: boolean; hasProof: boolean; since: Since; t: T }) {
  return (
    <li className={cn(ROW, columns(hasProof), "py-1.5 pl-10")}>
      <p className="flex min-w-0 gap-x-3">
        {number && <span className="min-w-6 shrink-0 text-muted-foreground tabular-nums">{number}</span>}
        <span className="min-w-0"><Link href={taskPath(siteId, task.id)} className="outline-offset-2 after:absolute after:inset-0">{placeName(task, t)}</Link>{hasEffort && <Beside effort={[task.effort, task.effort]} t={t} />}</span>
      </p>
      <span className="empty:hidden lg:empty:block">{task.state === "accepted" && <Badge variant="neutral">{t("tasks.state.accepted")}</Badge>}</span>
      {hasProof && <Proof task={task} since={since} t={t} />}
      {hasEffort && <Effort effort={[task.effort, task.effort]} isInTable t={t} />}
    </li>
  );
}
