import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { SegmentedControl } from "@/components/segmented-control";
import { StatusLine } from "@/components/status-line";
import { TimelineEntry, TimelineList } from "@/components/timeline-list";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import type { RoundDeps } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { BeforeAfter } from "@/platform/shell/before-after";
import { Explain } from "@/platform/shell/explain";
import { type Alert, isLate as isLongAgo } from "../alerts";
import { NOT_LET_IN } from "../uptime";
import { type ChangeRow, changesNow } from "./changes-read";
import { CHANGES_ID, MarkChanges } from "./mark-changes";

const ASKED = z.object({ view: z.enum(["open", "all"]).optional().catch(undefined), page: z.coerce.number().int().min(1).max(10_000).catch(1) });
const LINK = "underline underline-offset-4";
/** What stops visitors stands in red, what may cost visibility in amber. */
const MARK = { outage: "danger", bots_refused: "danger", out_of_index: "warning", bot_errors: "warning", no_bot_visits: "warning", presence_down: "danger", wrong_fact: "danger" } as const satisfies Record<Exclude<Alert["code"], "change">, string>;

const isElsewhere = (code: keyof typeof MARK) => code !== "outage";

/** Whether the website answers, what needs a decision and everything that changed on it. */
export async function ChangesAndAlerts({ siteId, deps, search }: { siteId: string; deps: Pick<RoundDeps, "compare">; search: Record<string, string | string[] | undefined> }) {
  await requireMember();
  if (!z.uuid().safeParse(siteId).success) notFound();
  const { view, page: asked } = ASKED.parse(search);
  const now = new Date();
  const [t, format, found] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(changesNow(siteId, { view, page: asked }, deps, now))]);
  if (!found) notFound();
  const { about: { timeZone, language, probedAt, probeMs, measureSince }, alerts, ended, open, shown, total, changes, page, pages, isWatched, nextLook, failing } = found;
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
  return (
    <div className="grid min-w-0 grid-cols-1 gap-10">
      <div className="grid gap-2">
        <div className="pl-4" data-testid="watch-status">
          <StatusLine
            tone={isDown ? "error" : failing || isLate || (isWatched && !probedAt) ? "stale" : "ok"}
            items={isWatched ? [answers, isLate && failing && !isNotLetIn && t("changes.lastMissed"), nextLook && nextLook > now ? t.rich("changes.nextLook", { ...bold, when: when(nextLook) }) : t("changes.lookSoon")] : [t("changes.afterZero")]}
          />
        </div>
        <Explain label={t("changes.how")}>
          <p>{t("changes.howUptime")}</p>
          <p>{t("changes.howLook")}</p>
          <p>{t("changes.howCheck")}</p>
        </Explain>
      </div>

      {alerts.length > 0 && (
        <Panel variant="plain" title={t("changes.alerts")} data-testid="alerts">
          <TimelineList label={t("changes.alerts")}>
            {alerts.map(({ code, since, isDay, measuredAt, values, href }) => (
              <TimelineEntry
                key={`${code}-${since.toISOString()}-${values.page ?? values.key ?? ""}`}
                at={since.toISOString()}
                time={t("changes.since", { when: isDay ? day(since) : when(since) })}
                marker={MARK[code]}
                title={<><span className="block font-medium [overflow-wrap:anywhere]">{t(`changes.alert.${code}`, values)}</span><span className="block text-text-secondary">{helpOf({ code, values })}{measuredAt && ` ${t("rounds.result.measured", { when: day(measuredAt) })}`}{isElsewhere(code) && !href.startsWith(here) && <> <Link href={href} className={LINK}>{t(`changes.alertLink.${code}`)}</Link></>}</span></>}
              />
            ))}
          </TimelineList>
        </Panel>
      )}

      {ended.length > 0 && (
        <Panel variant="plain" title={t("changes.ended.title")} data-testid="ended">
          <TimelineList label={t("changes.ended.title")}>
            {ended.map(({ id, agent, since, until }) => (
              <TimelineEntry key={id} at={since.toISOString()} time={t("changes.ended.when", { from: when(since), to: when(until!) })} marker="neutral" title={t(`changes.ended.${agent}`)} />
            ))}
          </TimelineList>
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
            <SegmentedControl
              label={t("changes.filter")}
              value={shown}
              // Not the control's own `count`: its muted figure has too little contrast.
              items={(["open", "all"] as const).map((value) => ({ value, label: t("questions.basketTotal", { name: t(`changes.view.${value}`), count: value === "open" ? open.length : total }), href: address(value) }))}
            />
            {changes.length ? (
              <TimelineList label={t("changes.list")}>
                {changes.map((one) => {
                  const name = nameOf(one);
                  const isOpen = open.includes(one.id);
                  return (
                    <TimelineEntry
                      key={one.id}
                      className="min-w-0"
                      at={one.at.toISOString()}
                      time={when(one.at)}
                      marker={isOpen ? "warning" : "neutral"}
                      title={
                        <>
                          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
                            {one.markedAt && <Badge variant="neutral">{t(one.planned ? "changes.planned" : "changes.notPlanned")}</Badge>}
                            {one.address && one.field !== "date" && (!one.checked || one.checked.once) && <Badge variant="neutral">{t("changes.notChecked")}</Badge>}
                            {one.checked && !one.checked.once && <Badge variant={one.checked.ok ? "success" : "danger"}>{t(!one.checked.ok ? "changes.wrong" : one.isSent ? "changes.checkedSent" : "changes.checked")}</Badge>}
                          </span>
                          <BeforeAfter change={one} language={language} isShort />
                          {one.checked && !one.checked.ok && !one.checked.once && <span className="block text-text-secondary [overflow-wrap:anywhere]">{wrongIn(one.checked)}</span>}
                        </>
                      }
                      comment={one.note}
                      action={
                        one.field !== "date" && (
                          <MarkChanges siteId={siteId} ids={[one.id]} label={t(one.markedAt ? "changes.again" : "changes.mark")} name={name} question={t("changes.question")} about={`${name}. ${movesCycle}`} note={one.note ?? ""}>
                            <BeforeAfter change={one} language={language} />
                          </MarkChanges>
                        )
                      }
                    />
                  );
                })}
              </TimelineList>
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
    </div>
  );
}
