import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { z } from "zod";
import { CopyField } from "@/components/copy-field";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { TimelineList } from "@/components/timeline-list";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { hitClass } from "@/components/ui/control";
import { cn } from "cn";
import { detailsIn } from "@/features/site-audit";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import type { Checked } from "../check";
import { canLook, checkOf } from "../matters";
import { type Cause, placeOf } from "../proposals";
import { type TaskNow, taskOf } from "../read";
import { foundName, guideOf, markdownOf, titleOf, type Words } from "./guide-text";
import { CheckButton, CopyTask, DecideButton, DismissTask, TASK_STATE_ID } from "./task-actions";

const taskNow = async (siteId: string, taskId: string) => (z.uuid().safeParse(siteId).success && z.uuid().safeParse(taskId).success ? withoutQueryValues(taskOf(siteId, taskId)) : null);

/** The name of the page; null when there is no such task. */
export async function taskTitle(siteId: string, taskId: string) {
  const [t, now] = await Promise.all([getTranslations(), taskNow(siteId, taskId)]);
  return now ? titleOf(now.task, t) : t("tasks.missingTitle");
}

/** The colour of a state, always beside its word. */
export const STATE = { open: "neutral", accepted: "info", done: "success", dismissed: "neutral" } as const;

/** One task as a guide: why, what, where, check. `nextStep`: what to go on with once nothing is left to do here. */
export async function TaskPage({ siteId, taskId, nextStep }: { siteId: string; taskId: string; nextStep: ReactNode }) {
  const { user } = await requireMember();
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), taskNow(siteId, taskId)]);
  const back = <Link href={`/sites/${siteId}`} className={cn(hitClass, "justify-self-start text-sm underline underline-offset-4")}>{t("tasks.back")}</Link>;
  if (!now) return <EmptyState title={t("tasks.missingTitle")} description={t("tasks.missingHelp")} action={back} />;
  const { task, site, decisions } = now;
  const words: Words = { t, format, timeZone: site.timeZone, language: site.language };
  const guide = guideOf(now, words);
  /** The name of a page of this website, which opens its sheet; null for any other place. */
  const pageName = (address: string) => {
    const page = placeOf(address, site.host);
    return page.startsWith("/") ? <Link href={`/sites/${siteId}/tasks/${taskId}?${new URLSearchParams({ page })}`} scroll={false} className="underline underline-offset-4">{page === "/" ? t("audit.home") : page}</Link> : null;
  };
  const isOpen = !task.goneAt && (task.state === "open" || task.state === "accepted");
  // There is nothing to do about a task that rested on a wrong reading, so it gives no instructions.
  const isWithdrawn = !!withdrawalOf(now);
  const act = { siteId, taskId, seen: decisions[0]?.id ?? null };
  const looks = task.reasons.some(canLook);
  const checked = decisions.find(({ kind }) => kind === "checked");
  return (
    <article className="grid w-full max-w-work min-w-0 gap-10" data-testid="task">
      <header className="grid min-w-0 gap-4">
        {back}
        <div className="grid min-w-0 gap-2">
          <h2 className="text-2xl font-medium text-balance [overflow-wrap:anywhere]">{guide.title}</h2>
          <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-text-secondary [overflow-wrap:anywhere]">
            <li className="text-foreground">{task.topicId ? guide.place : pageName(task.place) ?? guide.place}</li>
            <li>{task.stage ? t("tasks.stage", { stage: task.stage, name: t(`score.stage.${task.stage}`) }) : t("tasks.noStage")}</li>
            <li>{t(`tasks.impact.${task.impact}`)}</li>
            <li>{t(`tasks.effort.${task.effort}`)}</li>
            <li>{t(`tasks.owner.${task.owner}`)}</li>
          </ul>
        </div>
        <div id={TASK_STATE_ID} tabIndex={-1} className="grid justify-items-start gap-2 text-sm" data-testid="task-state">
          <Badge variant={isWithdrawn ? "neutral" : STATE[task.state]}>{isWithdrawn ? t("tasks.kind.withdrawn") : t(`tasks.state.${task.state}`)}</Badge>
          <StateText now={now} userId={user.id} words={words} />
        </div>
        <div className="flex flex-wrap gap-2">
          {isOpen && task.state === "open" && <DecideButton {...act} what="accepted" />}
          {!isWithdrawn && <CopyTask text={markdownOf(guide, site.host + site.basePath, t)} />}
          {isOpen && <DismissTask {...act} />}
          {!isOpen && !task.goneAt && <DecideButton {...act} what="reopened" />}
        </div>
        {!isOpen && nextStep}
      </header>

      <Panel variant="plain" title={t(isWithdrawn ? "tasks.whyThen" : "tasks.why")}>
        <div className="grid min-w-0 gap-6 text-sm">
          {!isWithdrawn && <p className="max-w-2xl">{guide.why}</p>}
          <ul aria-label={t("tasks.reasons")} className="grid min-w-0 gap-6">
            {guide.reasons.map((one) => (
              <li key={one.key} className="grid min-w-0 gap-3 border-t border-border pt-4 [overflow-wrap:anywhere]">
                <div className="grid gap-1">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-medium">{one.name}</span>{!isWithdrawn && <Badge variant={one.isGuess ? "warning" : "neutral"}>{one.evidence}</Badge>}</p>
                  {one.what && <p className="max-w-2xl text-text-secondary">{one.what}</p>}
                </div>
                {(one.details.length > 0 || one.pages.length > 0) && <Facts items={[...one.details, ...(one.pages.length ? [{ key: "pages", label: t("audit.pagesTitle"), value: one.pages }] : [])].map((each) => ({ ...factOf(each), ...(each.key === "pages" && { value: <ul className="grid gap-1">{one.pages.map((address) => <li key={address}>{pageName(address) ?? address}</li>)}</ul> }) }))} />}
                <p className="text-xs text-muted-foreground">{[one.measured, one.settles].filter(Boolean).join(". ")}</p>
              </li>
            ))}
          </ul>
        </div>
      </Panel>

      {!isWithdrawn && <>
      <Panel variant="plain" title={t("tasks.what")}>
        <div className="grid min-w-0 gap-5 text-sm">
          {guide.guess && <p className="max-w-2xl">{guide.guess}</p>}
          <p className="max-w-2xl">{guide.what}</p>
          {guide.today.length > 0 && (
            <section className="grid gap-2">
              <h3 className="font-medium">{t("tasks.today")}</h3>
              <Facts items={guide.today.map(factOf)} />
            </section>
          )}
          {guide.fresh.map(({ label, value }) => (
            <div key={`${label} ${value}`} className="grid gap-2">
              <h3 className="font-medium">{label}</h3>
              <CopyField label={label} value={value} />
            </div>
          ))}
          {guide.ask && (
            <section className="grid justify-items-start gap-2" data-testid="task-question">
              <h3 className="font-medium">{t("tasks.ask")}</h3>
              <p className="max-w-2xl">{guide.ask.question}</p>
              <p className="max-w-2xl text-text-secondary">{guide.ask.help}</p>
              <Link href={`/sites/${siteId}/settings/facts`} className={buttonVariants({ variant: "secondary" })}>{t("tasks.toFacts")}</Link>
            </section>
          )}
        </div>
      </Panel>

      <Panel variant="plain" title={t("tasks.where")}>
        <div className="grid gap-3 text-sm">
          <ol className="grid max-w-2xl list-decimal gap-2 pl-5 marker:text-muted-foreground">{guide.where.map((step) => <li key={step}>{step}</li>)}</ol>
          {guide.isNeutral && <p className="max-w-2xl text-xs text-muted-foreground">{t("tasks.neutralWhere")}</p>}
        </div>
      </Panel>

      <Panel variant="plain" title={t("tasks.check")}>
        <div className="grid justify-items-start gap-4 text-sm">
          <div className="grid max-w-2xl gap-1">{guide.check.map((one) => <p key={one}>{one}</p>)}</div>
          {/* Always there, so that a screen reader hears what a look has found. */}
          <div role="status" className="grid w-full min-w-0 gap-2 empty:hidden" data-testid="task-checked">
            {checked && <LastCheck result={checked.result as unknown as Checked} words={words} />}
          </div>
          {isOpen && (looks ? <CheckButton {...act} /> : <DecideButton {...act} what="done" variant="default" />)}
          <p className="max-w-2xl text-xs text-muted-foreground">{t("tasks.checkLater")}</p>
        </div>
      </Panel>
      </>}

      {decisions.length > 0 && (
        <Panel variant="plain" title={t("tasks.history")}>
          <TimelineList
            label={t("tasks.history")}
            items={decisions.map(({ id, kind, reason, at, by, who }) => ({
              id,
              at: at.toISOString(),
              time: format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: site.timeZone }),
              marker: kind === "done" ? "success" : "neutral",
              title: t("tasks.by", { what: t(`tasks.kind.${kind}`), who: who ?? t(by ? "tasks.someone" : "tasks.app") }),
              comment: (kind === "withdrawn" && reason ? t(`tasks.withdrawnWhy.${reason as Cause}`) : reason) ?? undefined,
            }))}
          />
        </Panel>
      )}
    </article>
  );
}

const factOf = ({ key, label, value, lang }: { key: string; label: string; value: string | string[]; lang?: string }) => ({ key, label, wide: Array.isArray(value), value: Array.isArray(value) ? <ul className="grid gap-1" lang={lang}>{value.map((one, i) => <li key={`${one} ${i}`}>{one}</li>)}</ul> : value });

/** The decision that took the task out of the queue as it is now, when it was withdrawn: they have one moment. */
const withdrawalOf = ({ task, decisions }: Pick<TaskNow, "task" | "decisions">) => decisions.find(({ kind, at }) => kind === "withdrawn" && at.getTime() === task.goneAt?.getTime());

/** Why the task is in its state, when there is something to say. */
function StateText({ now: { task, decisions }, userId, words: { t } }: { now: TaskNow; userId: string; words: Words }) {
  const withdrawal = withdrawalOf({ task, decisions });
  if (withdrawal) return <p className="max-w-2xl">{t("tasks.withdrawn")}{withdrawal.reason && ` ${t(`tasks.withdrawnWhy.${withdrawal.reason as Cause}`)}`}</p>;
  if (task.goneAt) return <p>{t("tasks.gone")}</p>;
  if (task.state === "dismissed") return <p className="max-w-2xl [overflow-wrap:anywhere]">{t("tasks.dismissedWhy", { reason: decisions.find(({ kind }) => kind === "dismissed")?.reason ?? "–" })}</p>;
  if (task.state !== "done") return null;
  if (task.doneHow === "seen") return <p>{t("tasks.doneHow.seen")}</p>;
  const word = decisions.find(({ kind }) => kind === "done");
  // A person's word closes for good only what the app can never see.
  const how = task.reasons.every(({ code }) => checkOf(code) === "person") ? "person" : "later";
  return <p>{word?.by === userId ? t(`tasks.doneHow.${how}`) : t(`tasks.doneHow.${how}By`, { who: word?.who ?? t("tasks.someone") })}</p>;
}

/** What the last look at the website saw. */
function LastCheck({ result: { outcome, isDone, why, asked, at, still, later, left }, words }: { result: Checked; words: Words }) {
  const { t, format, language, timeZone } = words;
  const names = (codes: { code: string }[]) => format.list([...new Set(codes.map(({ code }) => foundName({ code, details: {} }, t)))]);
  const [next, own] = [later.filter(({ by }) => by === "next_measurement"), later.filter(({ by }) => by === "person")];
  const when = format.dateTime(new Date(at), { dateStyle: "medium", timeStyle: "short", timeZone });
  return (
    <>
      <p className="font-medium">
        {outcome === "seen" ? (isDone ? t("tasks.checked.seen") : t("tasks.checked.seenHere", { pages: format.list(left.map((one) => (one === "/" ? t("audit.home") : one))) })) : outcome === "still" ? t("tasks.checked.still") : t("tasks.checked.unread", { why: reasonText(t, why) })}
      </p>
      {outcome === "still" && (
        <ul className="grid gap-4 [overflow-wrap:anywhere]">
          {still.map(({ code, details }, i) => {
            const seen = detailsIn({ code, details }, { t, format, language });
            return <li key={`${code}-${i}`} className="grid gap-2"><span>{foundName({ code, details }, t)}</span>{seen.length > 0 && <Facts items={seen.map(factOf)} />}</li>;
          })}
        </ul>
      )}
      {next.length > 0 && <p className="max-w-2xl text-text-secondary">{t("tasks.checked.later", { list: names(next) })}</p>}
      {own.length > 0 && <p className="max-w-2xl text-text-secondary">{t("tasks.checked.person", { list: names(own) })}</p>}
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{asked ? t("tasks.checked.at", { when, what: asked }) : t("tasks.checked.atHome", { when })}</p>
    </>
  );
}
