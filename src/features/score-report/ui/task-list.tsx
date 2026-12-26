import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { SectionTabs } from "@/components/section-tabs";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { closedTasks } from "../read";
import { placeName, titleOf } from "./guide-text";
import { QueueRow, resultNow, taskPath } from "./site-result";
import { STATE, StateText, withdrawalOf } from "./task-page";

const LISTS = ["queue", "held", "closed"] as const;
/** Rows on the page at once. */
const PAGE = 25;
const ASKED = z.object({ list: z.enum(LISTS).catch("queue"), page: z.coerce.number().int().min(1).catch(1) });

/** Every task of a site: what to do now, what comes later, what waits for the website, and what is closed. `nextStep`: what to go on with when there is no task to do. */
export async function TaskList({ siteId, search, nextStep }: { siteId: string; search: Record<string, string | string[] | undefined>; nextStep: ReactNode }) {
  const { user } = await requireMember();
  const [t, format, { timeZone, scored, work }] = await Promise.all([getTranslations(), getFormatter(), resultNow(siteId)]);
  if (!work)
    return (
      <div className="grid w-full max-w-work min-w-0 gap-4" data-testid="tasks-before">
        <p className="max-w-2xl text-sm">{t("tasks.list.before")}</p>
        {nextStep}
      </div>
    );

  const { list, page: asked } = ASKED.parse(search);
  const lists = { queue: work.rest, held: work.waiting, closed: await withoutQueryValues(closedTasks(siteId)) };
  const pages = Math.max(1, Math.ceil(lists[list].length / PAGE));
  const page = Math.min(asked, pages);
  const from = (page - 1) * PAGE;
  const cut = <Task,>(all: Task[]) => all.slice(from, from + PAGE);
  const address = (to: (typeof LISTS)[number], number = 1) => {
    const query = new URLSearchParams([...(to === "queue" ? [] : [["list", to]]), ...(number > 1 ? [["page", `${number}`]] : [])]).toString();
    return `/sites/${siteId}/tasks${query && `?${query}`}`;
  };
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });

  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {work.now.length ? (
        <Panel title={t("tasks.list.now")} description={t("score.nowHelp")} data-testid="tasks-now">
          <ol className="-mx-2 grid">
            {work.now.map((one, i) => <QueueRow key={one.id} siteId={siteId} task={one} number={i + 1} t={t} />)}
          </ol>
        </Panel>
      ) : (
        nextStep
      )}
      <div className="grid min-w-0 gap-4" data-testid="tasks-list">
        <SectionTabs label={t("tasks.list.label")} current={address(list)} tabs={LISTS.map((one) => ({ href: address(one), label: t(`tasks.list.${one}`), count: lists[one].length }))} />
        {list === "closed" && scored?.recounted && <p className="max-w-2xl text-sm">{t("score.recounted", { when: day(scored.recounted) })}</p>}
        {!lists[list].length ? (
          <EmptyState compact title={t(`tasks.list.empty.${list}`)} description={t(`tasks.list.emptyHelp.${list}`)} />
        ) : list === "queue" ? (
          <ol className="-mx-2 grid">
            {cut(lists.queue).map((one, i) => <QueueRow key={one.id} siteId={siteId} task={one} number={work.now.length + from + i + 1} t={t} />)}
          </ol>
        ) : list === "held" ? (
          <>
            <p className="max-w-2xl text-sm">{t("tasks.list.heldWhy")}</p>
            <ul className="-mx-2 grid">
              {cut(lists.held).map((one) => <QueueRow key={one.id} siteId={siteId} task={one} t={t} />)}
            </ul>
          </>
        ) : (
          <ul className="grid">
            {cut(lists.closed).map(({ task, decisions, at }) => {
              const state = withdrawalOf({ task, decisions }) ? t("tasks.kind.withdrawn") : task.goneAt ? t("tasks.list.gone") : t(`tasks.state.${task.state}`);
              return (
                <li key={task.id} className="grid min-w-0 gap-1 border-b border-border py-3 text-sm [overflow-wrap:anywhere]">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={taskPath(siteId, task.id)} className="font-medium underline underline-offset-4">{titleOf(task, t)}</Link>
                    <Badge variant={task.goneAt ? "neutral" : STATE[task.state]}>{state}</Badge>
                  </p>
                  <StateText now={{ task, decisions }} userId={user.id} t={t} />
                  <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{placeName(task, t)}</span>
                    {at && <span>{day(at)}</span>}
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
