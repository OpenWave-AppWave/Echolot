import { getFormatter, getTranslations } from "next-intl/server";
import { cn } from "cn";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { SectionTabs } from "@/components/section-tabs";
import { StatusLine } from "@/components/status-line";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { RoundDeps } from "@/lib/comparison";
import { dayIn } from "@/lib/days";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { BeforeAfter } from "@/platform/shell/before-after";
import { Conclusion } from "@/platform/shell/calm";
import { Closed, Explain } from "@/platform/shell/explain";
import { type Alert, isLate as isLongAgo } from "../alerts";
import { NOT_LET_IN } from "../uptime";
import { type ChangeRow, changesNow, verdictOf } from "./changes-read";
import { LookLine } from "./look-line";
import { CHANGES_ID, MarkChanges } from "./mark-changes";

const ASKED = z.object({ view: z.enum(["open", "all"]).optional().catch(undefined), page: z.coerce.number().int().min(1).max(10_000).catch(1) });
const LINK = "inline-flex min-h-6 items-center underline underline-offset-4";
/** What stops visitors stands in red, what may cost visibility in amber. */
const MARK = { outage: "danger", bots_refused: "danger", out_of_index: "warning", bot_errors: "warning", no_bot_visits: "warning", presence_down: "danger", wrong_fact: "danger" } as const satisfies Record<Exclude<Alert["code"], "change">, string>;
const FILL = { success: "bg-success", warning: "bg-warning", danger: "bg-destructive" } as const;
/** What the check of a change says, in the colour of what follows from it. */
const CHECKED = { good: ["success", "changes.checked"], sent: ["success", "changes.checkedSent"], toCheck: ["warning", "register.toCheck"], wrong: ["danger", "changes.wrong"] } as const;

/** One line on a wide screen; the button stands in the room at its end. */
const ROW = "grid min-w-0 gap-x-4 gap-y-1 py-2.5 pr-20 text-sm [overflow-wrap:anywhere] @4xl/main:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_12rem_7rem] @4xl/main:items-baseline";
const ACTION = "absolute top-2 right-0";
const ALERT = "grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 py-2.5 [overflow-wrap:anywhere] @3xl/main:grid-cols-[auto_minmax(0,1fr)_10rem_14rem]";

const isElsewhere = (code: keyof typeof MARK) => code !== "outage";
const Mark = ({ tone, className }: { tone: keyof typeof FILL; className?: string }) => <span aria-hidden className={cn("inline-block shrink-0 forced-color-adjust-none", FILL[tone], className)} />;

/** Whether the website answers, what needs a decision and everything that changed on it. */
export async function ChangesAndAlerts({ siteId, deps, search }: { siteId: string; deps: Pick<RoundDeps, "compare">; search: Record<string, string | string[] | undefined> }) {
  await requireMember();
  if (!z.uuid().safeParse(siteId).success) notFound();
  const { view, page: asked } = ASKED.parse(search);
  const now = new Date();
  const [t, format, found] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(changesNow(siteId, { view, page: asked }, deps, now))]);
  if (!found) notFound();
  const { about: { timeZone, language, probedAt, probeMs, measureSince }, alerts, ended, open, shown, total, changes, course, says, page, pages, isWatched, nextLook, failing } = found;
  const when = (at: Date) => format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
  const day = (at: Date) => format.dateTime(at, { day: "numeric", month: "short", timeZone });
  const bold = { b: (words: ReactNode) => <b>{words}</b> };
  const here = `/sites/${siteId}/changes`;
  const address = (view: "open" | "all", page = 1) => `${here}?${new URLSearchParams({ view, ...(page > 1 && { page: `${page}` }) })}`;
  const isLate = !!probedAt && isLongAgo(probedAt, now);
  const isNotLetIn = failing?.problem === NOT_LET_IN;
  const isDown = !isLate && !!failing?.confirmedAt && failing.second !== "no_block_seen";
  const answers = !probedAt
    ? t("changes.notProbed")
    : isLate
      ? t.rich("changes.probeLate", { ...bold, when: when(probedAt) })
      : failing
        ? t.rich(isNotLetIn ? "changes.notLetIn" : isDown ? "changes.down" : failing.confirmedAt ? "changes.downForUs" : "changes.oneMissed", { ...bold, when: when(failing.since) })
        : t.rich(probeMs === null ? "changes.up" : "changes.upIn", { ...bold, when: when(probedAt), time: format.number((probeMs ?? 0) / 1000, { style: "unit", unit: "second", maximumFractionDigits: 2 }) });
  const nameOf = ({ field, address: at }: ChangeRow) => t(`audit.changed.${field!}`, { page: at ?? "" });
  /** The same without its page, which stands on a line of its own. */
  const kindOf = ({ field }: ChangeRow) => t(`audit.changed.${field!}`, { page: "" }).replace(/:\s*$/, "");
  /** From where it was seen, and what was seen there. */
  const helpOf = ({ code, values }: { code: keyof typeof MARK; values: Alert["values"] }) => {
    if (code === "outage" || (code === "bots_refused" && values.from === "visit")) return [values.problem || !values.status ? t("changes.reason", { reason: reasonText(t, `${values.problem}`) }) : t("changes.code", { status: `${values.status}` }), t(`changes.second.${values.second as "none"}`)].join(" ");
    if (code === "presence_down") return t("changes.alertHelp.presence_down", { ...values, figure: t(`metrics.${values.metric as "buying_presence"}.name`) });
    if (code === "wrong_fact") return t(`changes.alertHelp.${values.known ? "wrong_fact" : "wrong_fact_unknown"}`, { ...values, platform: t(`answers.platform.${values.platform as "chatgpt"}`) });
    return code === "bots_refused" || code === "bot_errors" ? t(`changes.alertHelp.${code}`, { count: Number(values.count) }) : t(`changes.alertHelp.${code as "out_of_index"}`);
  };
  /** What is wrong with a page that was read again. */
  const wrongIn = ({ codes, stale }: NonNullable<ChangeRow["checked"]>) => [...new Set([...codes.map((code) => t(`changes.check.${t.has(`changes.check.${code}`) ? (code as "other") : "other"}`)), ...(stale.length ? [t("changes.stale", { pages: format.list(stale) })] : [])])].join(". ");
  const movesCycle = measureSince ? t("changes.movesCycle") : t("changes.closes");
  const said = { before: t("changes.afterZero"), waiting: t("changes.said.waiting", { count: alerts.length + open.length }), down: t("changes.said.down"), late: t("changes.said.late"), notLetIn: t("changes.said.notLetIn"), failing: t("changes.said.failing"), clear: t("changes.said.clear") }[says];
  // Without a measurement or a visit of now there is nothing to be glad or worried about.
  const tone = says === "clear" ? "success" : says === "down" || (says === "waiting" && alerts.some(({ code }) => MARK[code] === "danger")) ? "danger" : says === "waiting" ? "warning" : null;
  const checkOf = (one: ChangeRow) => {
    const verdict = verdictOf(one);
    if (verdict !== "unread") return <Badge variant={CHECKED[verdict][0]} className="h-auto min-h-5 py-0.5 whitespace-normal">{t(CHECKED[verdict][1])}</Badge>;
    // Nothing is read again after a change of a file, or of a date alone.
    return one.address && one.field !== "date" && <span className="text-xs text-muted-foreground">{t("changes.notChecked")}</span>;
  };
  const decide = (group: ChangeRow[], name: string) => {
    const [one] = group;
    if (one.field === "date") return null;
    return (
      <div className={ACTION}>
        <MarkChanges siteId={siteId} ids={group.map(({ id }) => id)} label={t(one.markedAt ? "changes.again" : "changes.mark")} name={name} question={group.length > 1 ? t("changes.questionAll", { count: group.length }) : t("changes.question")} about={`${name}. ${movesCycle}`} note={one.note ?? ""}>
          {group.length === 1 && <BeforeAfter change={one} language={language} />}
        </MarkChanges>
      </div>
    );
  };
  /** What a row says of its change, or of all of them when they are alike. */
  const cells = (group: ChangeRow[]) => {
    const [one] = group;
    const isMany = group.length > 1;
    const wrong = one.checked && !one.checked.ok && !one.checked.once && wrongIn(one.checked);
    return (
      <>
        <span className="min-w-0">
          <span className="flex items-start gap-1.5 font-medium">{isMany && <ChevronRight aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground group-open:rotate-90" />}{kindOf(one)}</span>
          {(isMany || one.address) && <span className={cn("block text-xs text-muted-foreground", isMany && "pl-5.5")}>{isMany ? t("changes.onPages", { count: group.length }) : one.address}</span>}
        </span>
        <span className="grid min-w-0 gap-0.5">
          {!isMany && <BeforeAfter change={one} language={language} isShort />}
          {wrong && <span className="max-w-[56ch] text-xs text-text-secondary">{wrong}</span>}
          {one.note && <span className="max-w-[56ch] text-xs text-text-secondary">{one.note}</span>}
        </span>
        <span className="empty:hidden @4xl/main:empty:block">{checkOf(one)}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          <time dateTime={one.at.toISOString()}>{isMany ? day(one.at) : when(one.at)}</time>
          {one.markedAt && <span className="block">{t(one.planned ? "changes.planned" : "changes.notPlanned")}</span>}
        </span>
      </>
    );
  };
  return (
    <div className="grid min-w-0 grid-cols-1 gap-10">
      <div className="grid gap-3">
        <Conclusion>{tone && <Mark tone={tone} className="mr-3 size-3" />}{said}</Conclusion>
        {/* Before point zero nobody looks; that it does not answer is said above and in the first alert. */}
        {says !== "before" && says !== "down" && (
          <div className="pl-4" data-testid="watch-status">
            <StatusLine tone={isDown ? "error" : failing || isLate ? "stale" : probedAt ? "ok" : "neutral"} items={[answers, isLate && failing && !isNotLetIn && t("changes.lastMissed")]} />
          </div>
        )}
      </div>

      {alerts.length > 0 && (
        <Panel variant="plain" title={t("changes.alerts")} data-testid="alerts">
          <ul aria-label={t("changes.alerts")} className="grid divide-y divide-border border-y border-border text-sm">
            {alerts.map(({ code, since, isDay, measuredAt, values, href }) => {
              const help = [helpOf({ code, values }), measuredAt && t("rounds.result.measured", { when: day(measuredAt) })].filter(Boolean).join(" ");
              const isSaid = code === "outage" && says === "down";
              return (
                <li key={`${code}-${since.toISOString()}-${values.page ?? values.key ?? ""}`} className={ALERT}>
                  <Mark tone={MARK[code]} className="mt-1.5 size-2" />
                  <span className="min-w-0 max-w-[56ch]"><span className="block font-medium">{isSaid ? help : t(`changes.alert.${code}`, values)}</span>{!isSaid && <span className="block text-text-secondary">{help}</span>}</span>
                  <span className="col-start-2 text-xs text-muted-foreground tabular-nums @3xl/main:col-start-auto @3xl/main:leading-5">{t("changes.since", { when: isDay ? day(since) : when(since) })}</span>
                  <span className="col-start-2 empty:hidden @3xl/main:col-start-auto @3xl/main:-my-0.5 @3xl/main:justify-self-end">{isElsewhere(code) && !href.startsWith(here) && <Link href={href} className={LINK}>{t(`changes.alertLink.${code}`)}</Link>}</span>
                </li>
              );
            })}
            {/* The first line counts them too, so they are not left out here. */}
            {open.length > 0 && (
              <li className={ALERT}>
                <Mark tone="warning" className="mt-1.5 size-2" />
                <span className="font-medium">{t("changes.list")}</span>
                <span className="hidden @3xl/main:block" />
                <Link href={`${address("open")}#${CHANGES_ID}`} className={cn(LINK, "col-start-2 justify-self-start @3xl/main:-my-0.5 @3xl/main:col-start-auto @3xl/main:justify-self-end")}>{t("questions.basketTotal", { name: t("changes.view.open"), count: open.length })}</Link>
              </li>
            )}
          </ul>
        </Panel>
      )}

      {course.filter(({ count }) => count !== null).length > 1 && course.some(({ count }) => count) && (
        <Panel variant="plain" title={t("changes.byDay")} description={t("changes.period")} data-testid="changes-by-day">
          <LookLine last={t.raw("changes.lastLook")} label={t("changes.byDay")} today={dayIn(now, timeZone)} emptyNote={t("changes.none")} points={course.map(({ day: date, count }) => ({ date, value: count, text: count === null ? t("changes.notLooked") : t("changes.count", { count }) }))} />
        </Panel>
      )}

      <Panel
        variant="plain"
        title={<span id={CHANGES_ID} tabIndex={-1}>{t("changes.list")}</span>}
        action={shown === "open" && open.length > 1 && <MarkChanges siteId={siteId} ids={open} label={t("changes.markAll", { count: open.length })} question={t("changes.questionAll", { count: open.length })} about={movesCycle} />}
        data-testid="changes"
      >
        {total === 0 ? (
          <EmptyState headingLevel={3} title={t("changes.none")} description={isWatched ? t("changes.noneHelp") : undefined} />
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-4">
            <SectionTabs label={t("changes.filter")} current={address(shown)} tabs={(["open", "all"] as const).map((value) => ({ href: address(value), label: t(`changes.view.${value}`), count: value === "open" ? open.length : total }))} />
            {changes.length ? (
              <ul aria-label={t("changes.list")} className="grid divide-y divide-border">
                {changes.map((group) => {
                  const [one] = group;
                  if (group.length === 1) return <li key={one.id} className="relative"><div className={ROW}>{cells(group)}</div>{decide(group, nameOf(one))}</li>;
                  return (
                    <li key={one.id} className="relative">
                      {/* Before the rows it decides about, so that nobody goes through all of them by keyboard first. */}
                      {decide(group, `${kindOf(one)}, ${t("changes.onPages", { count: group.length })}`)}
                      <details className="group">
                        <summary className={cn(ROW, "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>{cells(group)}</summary>
                        <ul className="grid pb-2">
                          {group.map((each) => <li key={each.id} className="relative"><div className={cn(ROW, "py-2")}><span className="min-w-0 pl-5.5">{each.address}</span><BeforeAfter change={each} language={language} isShort /></div>{decide([each], nameOf(each))}</li>)}
                        </ul>
                      </details>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-text-secondary">{t("changes.nothingOpen")}</p>
            )}
            {pages > 1 && (
              <nav aria-label={t("costs.pages")} className="flex flex-wrap items-center gap-3 text-sm">
                {page > 1 && <Link href={address(shown, page - 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("costs.newer")}</Link>}
                <span>{t("costs.pageOf", { page, pages })}</span>
                {page < pages && <Link href={address(shown, page + 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>{t("costs.older")}</Link>}
              </nav>
            )}
          </div>
        )}
      </Panel>

      <div className="grid gap-5">
        {ended.length > 0 && (
          <div data-testid="ended">
            <Closed title={t("changes.ended.title")} count={ended.length}>
              <ul aria-label={t("changes.ended.title")} className="grid gap-2 text-sm">
                {ended.map(({ id, agent, since, until }) => <li key={id} className="flex flex-wrap gap-x-4"><span>{t(`changes.ended.${agent}`)}</span><span className="text-text-secondary tabular-nums">{t("changes.ended.when", { from: when(since), to: when(until!) })}</span></li>)}
              </ul>
            </Closed>
          </div>
        )}
        <Explain label={t("changes.how")}>
          {isWatched && <p>{nextLook && nextLook > now ? t.rich("changes.nextLook", { ...bold, when: when(nextLook) }) : t("changes.lookSoon")}.</p>}
          <p>{t("changes.howUptime")}</p>
          <p>{t("changes.howLook")}</p>
          <p>{t("changes.howCheck")}</p>
        </Explain>
      </div>
    </div>
  );
}
