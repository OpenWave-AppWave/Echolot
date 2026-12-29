import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { Facts } from "@/components/facts";
import { SegmentedControl } from "@/components/segmented-control";
import { TimelineList } from "@/components/timeline-list";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { hitClass } from "@/components/ui/control";
import { cn } from "cn";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Conclusion, ShareBar } from "@/platform/shell/calm";
import type { BriefDeps } from "../brief/data";
import { contentFor } from "../brief/read";
import type { Checked } from "../check";
import { evidenceOf } from "../evidence";
import { groupsOf } from "../groups";
import { canLook, checkOf } from "../matters";
import { type Cause, placeOf } from "../proposals";
import { type TaskNow, taskOf } from "../read";
import { evidenceHref, pagesOf, panelOf } from "../where";
import { guideOf, markdownOf, messageOf, type T, titleOf, type Words } from "./guide-text";
import { resultNow } from "./site-result";
import { CheckButton, CopyTask, DecideButton, DismissTask, TASK_STATE_ID } from "./task-actions";
import { factOf, LastCheck, OwnSteps, Request } from "./task-steps";

const taskNow = async (siteId: string, taskId: string) => (z.uuid().safeParse(siteId).success && z.uuid().safeParse(taskId).success ? withoutQueryValues(taskOf(siteId, taskId)) : null);

/** The name of the page; null when there is no such task. */
export async function taskTitle(siteId: string, taskId: string) {
  const [t, now] = await Promise.all([getTranslations(), taskNow(siteId, taskId)]);
  return now ? titleOf(now.task, t) : t("tasks.missingTitle");
}

/** Shares of something bad: the more of them, the worse. Any other share is only what the task is about, so its bar takes no side. */
const BAD = new Set(["facts_old", "facts_invented", "absent_listings", "absent_prices", "absent_rankings", "bots_absent", "firm_confused", "vacant"]);

/** Whether this task is to be done now, and the open ones of the same kind beside it, counted as the list of tasks shows them: those of now stand apart there. */
async function placeInQueue(siteId: string, { id, matter, isGuess }: TaskNow["task"], ofRound?: string[]) {
  const { work } = await resultNow(siteId);
  if (!work) return { isNow: false, same: null };
  const now = ofRound ?? work.now.map((one) => one.id);
  const lists = [["", [...work.now, ...work.rest]], ["held", work.waiting]] as const;
  for (const [list, tasks] of lists) {
    const group = groupsOf(tasks.filter((one) => !now.includes(one.id))).find((one) => one.matter === matter && one.isGuess === isGuess);
    if (!group?.tasks.some((one) => one.id !== id)) continue;
    const query = new URLSearchParams({ ...(list && { list }), kind: matter, ...(isGuess && { guess: "1" }) });
    return { isNow: now.includes(id), same: { unit: group.unit, count: group.tasks.length, href: `/sites/${siteId}/tasks?${query}#tasks-list` } };
  }
  return { isNow: now.includes(id), same: null };
}

/** The colour of a state, always beside its word. */
export const STATE = { open: "neutral", accepted: "info", done: "success", dismissed: "neutral" } as const;

/**
 * One task: the proof drawn, then the steps of the hand or the request for somebody else; everything else is folded.
 * A task that asks and has nothing ready is a decision first: `choose` holds its buttons, shown when the versions are known.
 * `nextStep`: what to go on with once nothing is left to do here.
 */
export async function TaskPage({ siteId, taskId, nextStep, search = {}, choose, help, article, moves, movesAbout, ofRound, register }: { siteId: string; taskId: string; nextStep: ReactNode; search?: Record<string, string | string[] | undefined>; choose?: ReactNode; /** The way to the tutorial these reasons need, under "where". */ help?: (reasons: { code: string; details?: Record<string, unknown> }[]) => ReactNode; /** The article about the question of this task, or the button that begins one. */ article?: (topicId: string) => ReactNode; /** The figure this task should move and its value today, in one line. */ moves?: ReactNode; /** The same with the day of the check. */ movesAbout?: ReactNode; /** The open tasks of the round. Without a round the first of the queue are those of now. */ ofRound?: string[]; /** The facts of the site as another feature keeps them. Without them no brief is shown, for nobody could say which facts are disputed. */ register?: Pick<BriefDeps, "registerOf" | "contradictions"> }) {
  const { user } = await requireMember();
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), taskNow(siteId, taskId)]);
  const back = <Link href={`/sites/${siteId}/tasks`} className={cn(hitClass, "justify-self-start text-sm underline underline-offset-4")}>{t("tasks.backToList")}</Link>;
  if (!now) notFound();
  const { task, site, decisions, property } = now;
  const words: Words = { t, format, timeZone: site.timeZone, language: site.language };
  const guide = guideOf(now, words);
  const tutorial = help?.(task.reasons);
  const here = `/sites/${siteId}/tasks/${taskId}`;
  const chosen = search.who === "me" || search.who === "other" ? search.who : null;
  const view = chosen ?? (task.owner === "developer" ? "other" : "me");
  /** The name of a page of this website, which opens its sheet; null for any other place. */
  const pageName = (address: string) => {
    const page = placeOf(address, site.host);
    return page.startsWith("/") ? <Link href={`${here}?${new URLSearchParams({ ...(chosen && { who: chosen }), page })}`} scroll={false} className="underline underline-offset-4">{page === "/" ? t("audit.home") : page}</Link> : null;
  };
  const isOpen = !task.goneAt && (task.state === "open" || task.state === "accepted");
  // There is nothing to do about a task that rested on a wrong reading, so it gives no instructions.
  const isWithdrawn = !!withdrawalOf(now);
  // Nothing can be written before somebody answers, and the facts can hold the answer.
  const asking = isOpen && !guide.fresh.length && guide.ask?.inFacts ? guide.ask : null;
  const content = isOpen && task.topicId && register ? await withoutQueryValues(contentFor(siteId, task, register, { t, format, locale: await getLocale() })) : null;
  const { isNow, same } = isOpen ? await placeInQueue(siteId, task, ofRound) : { isNow: false, same: null };
  const act = { siteId, taskId, seen: decisions[0]?.id ?? null };
  const looks = task.reasons.some(canLook);
  const checked = decisions.find(({ kind }) => kind === "checked");
  // Always there on an open task, so that a screen reader hears what a look has found.
  const answer = (
    <div role="status" className="grid w-full min-w-0 gap-2 text-sm empty:hidden" data-testid="task-checked">
      {checked && <LastCheck result={checked.result as unknown as Checked} words={words} />}
    </div>
  );
  const check = (variant: "default" | "secondary") => (
    <div className="grid w-full min-w-0 justify-items-start gap-3">
      {looks ? <CheckButton {...act} variant={variant} /> : <DecideButton {...act} what="done" variant={variant} />}
      {answer}
    </div>
  );
  /** How the change will be seen, in one sentence: the one that fits the button. A person's word alone closes only what is all theirs. */
  const seenBy = looks ? guide.checkedBy.find((by) => by !== "next_measurement" && by !== "person") : guide.checkedBy.every((by) => by === "person") ? "person" : null;
  const sentence = t(`tasks.checkBy.${seenBy ?? "next_measurement"}`);
  const ask = guide.ask && (
    <div className="grid justify-items-start gap-2" data-testid="task-question">
      <p className="max-w-[56ch]">{guide.ask.question}</p>
      <Link href={`/sites/${siteId}/facts`} className={buttonVariants({ variant: "secondary" })}>{t("tasks.toFacts")}</Link>
    </div>
  );
  const proof = evidenceOf(task.reasons);
  const drawn = proof && ("of" in proof.values ? { value: proof.values.hits, of: proof.values.of } : "median" in proof.values ? { value: proof.values.reviews, of: proof.values.median } : null);
  const seeIt = evidenceHref(siteId, task, site.host);
  const named = pagesOf(task, site.host);
  const places = () => {
    const pages = named.slice(0, 3);
    return [
      ...pages.map(({ address, url }) => ({ href: url, label: pages.length === 1 ? t("tasks.open.page") : t("tasks.open.pageNamed", { page: address === "/" ? t("audit.home") : address }) })),
      ...panelOf(task, site, property).map(({ key, href }) => ({ href, label: t(`tasks.open.${key}`) })),
    ];
  };
  return (
    <article className="grid w-full max-w-work min-w-0 gap-10" data-testid="task">
      <header className="grid min-w-0 gap-4">
        {back}
        <div className="grid min-w-0 gap-2">
          <h1 className="text-2xl font-medium text-balance [overflow-wrap:anywhere]">{asking && !task.isGuess ? asking.question : guide.title}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <p className="min-w-0 text-sm text-text-secondary [overflow-wrap:anywhere]">{task.topicId ? guide.place : pageName(task.place) ?? guide.place} · {t(`tasks.effort.${task.effort}`)}</p>
            {isNow && <Badge variant="warning">{t("score.now")}</Badge>}
          </div>
          {isOpen && moves}
          {isOpen && task.topicId && article?.(task.topicId)}
        </div>
        {/* An open task says its state only aloud: the focus comes here when the pressed button is gone. */}
        <div id={TASK_STATE_ID} tabIndex={-1} className={cn("grid justify-items-start gap-2 text-sm", isOpen && task.state === "open" && "sr-only")} data-testid="task-state">
          <Badge variant={isWithdrawn ? "neutral" : STATE[task.state]}>{isWithdrawn ? t("tasks.kind.withdrawn") : t(`tasks.state.${task.state}`)}</Badge>
          <StateText now={now} userId={user.id} t={t} />
        </div>
        {!isOpen && (
          <>
            {!isWithdrawn && checked && answer}
            {nextStep}
            {!task.goneAt && <div><DecideButton {...act} what="reopened" /></div>}
          </>
        )}
      </header>

      {asking && (
        <div className="grid min-w-0 justify-items-start gap-4" data-testid="task-question">
          {/* A guess stays something to check: the question does not take its place. */}
          {task.isGuess && (
            <>
              <p className="max-w-[56ch]">{guide.guess}</p>
              <p className="text-base font-medium">{asking.question}</p>
            </>
          )}
          {guide.choice && choose ? (
            <>
              <div className="grid max-w-[56ch] gap-1 text-sm [overflow-wrap:anywhere]">
                <p>{t("tasks.decide.about", { what: [t(`register.types.${guide.choice.type}`), guide.choice.subject].filter(Boolean).join(", ") })}</p>
                {guide.choice.confirmed && <p>{t("tasks.decide.ends")}</p>}
              </div>
              {choose}
              <p className="text-xs text-muted-foreground">{t("tasks.decide.after")}</p>
            </>
          ) : <Link href={`/sites/${siteId}/facts`} className={buttonVariants()}>{t("tasks.decide.toFacts")}</Link>}
          {task.isGuess && <DismissTask {...act} label={t("tasks.decide.both")} />}
        </div>
      )}

      {isOpen && !asking && (
        <>
          <section className="grid min-w-0 justify-items-start gap-4 [overflow-wrap:anywhere]">
            {proof && (
              <div className="grid w-full gap-2">
                <Conclusion>{t(`tasks.proof.${proof.key}`, proof.values)}</Conclusion>
                {drawn && <div className="max-w-2xl"><ShareBar {...drawn} tone={BAD.has(proof.key) ? "danger" : "neutral"} /></div>}
                <p className="text-xs text-muted-foreground">{format.dateTime(new Date(proof.measuredAt), { dateStyle: "medium", timeZone: site.timeZone })}</p>
              </div>
            )}
            <p className="max-w-[56ch]">{guide.why}</p>
            {guide.guess && <p className="max-w-[56ch] text-sm">{guide.guess}</p>}
            {seeIt && <Link href={chosen && seeIt.includes("?page=") ? `${seeIt}&who=${chosen}` : seeIt} scroll={!seeIt.includes("?page=")} className={cn(hitClass, "text-sm underline underline-offset-4")}>{t("tasks.see")}</Link>}
          </section>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <h2 className="text-sm font-medium">{t("tasks.who.label")}</h2>
            <SegmentedControl label={t("tasks.who.label")} value={view} items={(["me", "other"] as const).map((value) => ({ value, label: t(`tasks.who.${value === "me" && guide.isOutside ? "meOutside" : value}`), href: `${here}?who=${value}` }))} />
          </div>
          {view === "me"
            ? <OwnSteps guide={guide} places={places()} more={Math.max(0, named.length - 3)} help={tutorial} ask={ask} sentence={sentence} check={check("default")} t={t} />
            : <><Request message={messageOf(guide, site.host + site.basePath, named.map(({ url }) => url), t, panelOf(task, site, property).some(({ key }) => key === "business") ? t("tasks.panel.business") : null)} brief={markdownOf(guide, site.host + site.basePath, t)} ask={ask} sentence={sentence} check={check("secondary")} t={t} />{tutorial}</>}
        </>
      )}

      {isOpen && (
        <div className="flex flex-wrap gap-2">
          {task.state === "open" && <DecideButton {...act} what="accepted" variant="ghost" />}
          <DismissTask {...act} />
        </div>
      )}

      {same && <Link href={same.href} className={cn(hitClass, "justify-self-start text-sm underline underline-offset-4")} data-testid="task-group">{t("tasks.group.same", { places: t(`tasks.group.${same.unit}`, { count: same.count }) })}</Link>}

      <div className="grid min-w-0 border-b border-border">
        {content && (
          <Folded title={t("tasks.brief.title")}>
            <div className="grid justify-items-start gap-3" data-testid="content-brief">
              <p className="max-w-[56ch] text-text-secondary">{t("tasks.brief.help")}</p>
              <CopyTask text={content.markdown} label={t("tasks.brief.copy")} />
            </div>
            <section className="grid gap-2">
              <h3 className="font-medium">{t("tasks.brief.question")}</h3>
              <p lang={site.language ?? "und"} className="max-w-[56ch]">{content.question}</p>
            </section>
            {content.parts.map(({ key, title, help: about, items, isNumbered }) => {
              const List = isNumbered ? "ol" : "ul";
              return (
                <section key={key} className="grid gap-2">
                  <h3 className="font-medium">{title}</h3>
                  {about && <p className="max-w-[56ch] text-text-secondary">{about}</p>}
                  {items.length > 0 && <List className={cn("grid max-w-[56ch] gap-1 pl-5 marker:text-muted-foreground", isNumbered ? "list-decimal" : "list-disc")}>{items.map((one, i) => <li key={`${i} ${one}`}>{one}</li>)}</List>}
                </section>
              );
            })}
          </Folded>
        )}
        <Folded title={t("tasks.folded.found", { count: guide.reasons.length })} isOpen={!isOpen}>
          {isWithdrawn && <p className="max-w-[56ch]">{t("tasks.whyThen")}</p>}
          {/* Where the proof above is not shown, its sentence stands here. */}
          {!isWithdrawn && (!isOpen || asking) && <p className="max-w-[56ch]">{guide.why}</p>}
          <ul aria-label={t("tasks.reasons")} className="grid min-w-0 gap-6">
            {guide.reasons.map((one) => (
              <li key={one.key} className="grid min-w-0 gap-3 border-t border-border pt-4">
                <div className="grid gap-1">
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><span className="font-medium">{one.name}</span>{!isWithdrawn && <Badge variant={one.isGuess ? "warning" : "neutral"}>{one.evidence}</Badge>}</p>
                  {one.what && <p className="max-w-[56ch] text-text-secondary">{one.what}</p>}
                </div>
                {(one.details.length > 0 || one.pages.length > 0) && <Facts items={[...one.details, ...(one.pages.length ? [{ key: "pages", label: t("audit.pagesTitle"), value: one.pages }] : [])].map((each) => ({ ...factOf(each), ...(each.key === "pages" && { value: <ul className="grid gap-1">{one.pages.map((address) => <li key={address}>{pageName(address) ?? address}</li>)}</ul> }) }))} />}
                <p className="text-xs text-muted-foreground">{[one.measured, one.settles].filter(Boolean).join(". ")}</p>
              </li>
            ))}
          </ul>
          {!isWithdrawn && guide.today.length > 0 && (
            <section className="grid gap-2">
              <h3 className="font-medium">{t("tasks.today")}</h3>
              <Facts items={guide.today.map(factOf)} />
            </section>
          )}
          {!isWithdrawn && guide.ask && <p className="max-w-[56ch] text-text-secondary">{guide.ask.help}</p>}
        </Folded>

        <Folded title={t("tasks.folded.about")}>
          <ul className="grid gap-1">
            <li>{task.stage ? t("tasks.stage", { stage: task.stage, name: t(`score.stage.${task.stage}`) }) : t("tasks.noStage")}</li>
            <li>{t(`tasks.impact.${task.impact}`)}</li>
            <li>{t(`tasks.effort.${task.effort}`)}</li>
            <li>{t(`tasks.owner.${task.owner}`)}</li>
          </ul>
          {isOpen && movesAbout}
          {!isWithdrawn && (
            <>
              <p className="max-w-[56ch]">{guide.what}</p>
              {guide.isNeutral && <p className="max-w-[56ch] text-text-secondary">{t("tasks.neutralWhere")}</p>}
              <div className="grid max-w-[56ch] gap-1 text-text-secondary">{guide.check.map((one) => <p key={one}>{one}</p>)}</div>
              <p className="max-w-[56ch] text-text-secondary">{t("tasks.checkLater")}</p>
            </>
          )}
        </Folded>

        {decisions.length > 0 && (
          <Folded title={t("tasks.folded.history", { count: decisions.length })}>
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
          </Folded>
        )}
      </div>
    </article>
  );
}

/** What nobody needs at first sight. */
function Folded({ title, isOpen = false, children }: { title: string; isOpen?: boolean; children: ReactNode }) {
  return (
    <details open={isOpen} className="border-t border-border">
      <summary className="cursor-pointer py-3"><h2 className="inline text-base font-medium">{title}</h2></summary>
      <div className="grid min-w-0 gap-6 pb-5 text-sm [overflow-wrap:anywhere]">{children}</div>
    </details>
  );
}

/** The decision that took the task out of the queue as it is now, when it was withdrawn: they have one moment. */
export const withdrawalOf = ({ task, decisions }: Pick<TaskNow, "task" | "decisions">) => decisions.find(({ kind, at }) => kind === "withdrawn" && at.getTime() === task.goneAt?.getTime());

/** Why the task is in its state, when there is something to say. */
export function StateText({ now: { task, decisions }, userId, t }: { now: Pick<TaskNow, "task" | "decisions">; userId: string; t: T }) {
  const withdrawal = withdrawalOf({ task, decisions });
  if (withdrawal) return <p className="max-w-[56ch]">{t("tasks.withdrawn")}{withdrawal.reason && ` ${t(`tasks.withdrawnWhy.${withdrawal.reason as Cause}`)}`}</p>;
  if (task.goneAt) return <p>{t("tasks.gone")}</p>;
  if (task.state === "dismissed") return <p className="max-w-[56ch] [overflow-wrap:anywhere]">{t("tasks.dismissedWhy", { reason: decisions.find(({ kind }) => kind === "dismissed")?.reason ?? "–" })}</p>;
  if (task.state !== "done") return null;
  if (task.doneHow === "seen") return <p>{t("tasks.doneHow.seen")}</p>;
  const word = decisions.find(({ kind }) => kind === "done");
  // A person's word closes for good only what the app can never see.
  const how = task.reasons.every(({ code }) => checkOf(code) === "person") ? "person" : "later";
  return <p>{word?.by === userId ? t(`tasks.doneHow.${how}`) : t(`tasks.doneHow.${how}By`, { who: word?.who ?? t("tasks.someone") })}</p>;
}
