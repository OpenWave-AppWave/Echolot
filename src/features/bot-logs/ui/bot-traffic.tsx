import { eq } from "drizzle-orm";
import type { ReactNode } from "react";
import Link from "next/link";
import { DayBars } from "@/components/day-bars";
import { FigureRow, Figure } from "@/components/figure";
import { Panel } from "@/components/panel";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { BOTS } from "../bots";
import { type BotFigure, OTHER_FIGURES, WEEK_FIGURES } from "../metrics";
import { type BotVisits, botVisits, isOfWeek, liveSource, PERIOD_DAYS } from "../view";
import { wordsOf } from "./words";

type Words = Awaited<ReturnType<typeof wordsOf>>;

/** Which bots read the website, from the logs of its server. Only visits from an address of the bot's owner count as the bot's. */
export async function BotTraffic({ siteId, figure, help }: { siteId: string; figure?: BotFigure; /** The way to the tutorial, while there are no logs. */ help?: ReactNode }) {
  const [data, source, [about]] = await Promise.all([withoutQueryValues(botVisits(siteId, figure)), withoutQueryValues(liveSource(siteId)), withoutQueryValues(db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)))]);
  const w = await wordsOf(about?.timeZone ?? "UTC");
  const { t, format, day, at, period, atLeast, nameOf } = w;
  const back = `/sites/${siteId}/traffic`;
  const connect = <Link href={`/sites/${siteId}/connect?others=open#logs`} className="underline underline-offset-4">{t(source ? "toCard" : data ? "addMore" : "toConnect")}</Link>;
  const silent = source?.silentSince && <p className="text-sm text-warning">{t("silent", { when: at(source.silentSince) })}</p>;
  /** Under the name of their row. */
  const parts = (counts: Record<string, number>) => <span className="block text-xs text-muted-foreground empty:hidden">{w.parts(counts)}</span>;
  const open = (metric: BotFigure) => <FigureLink metric={metric} href={`${back}?figure=${metric}`} />;
  return (
    <Panel id="bots" className="scroll-mt-20" variant="plain" title={t("title")} data-testid="traffic-bots">
      {!data ? (
        <div className="grid justify-items-start gap-1">
          {silent}
          <p className="text-sm text-text-secondary">{!silent && `${t(source?.heartbeatAt ? "connectedNoDay" : "unknown")} `}{connect}</p>
          {!source && help}
        </div>
      ) : (
        <div className="grid grid-cols-1 min-w-0 gap-6">
          <div className="grid max-w-[56ch] gap-2 text-sm text-text-secondary">
            {silent}
            <p>{t("span", { period: period(data.week) })} {connect}</p>
            {data.isDoubtful && <p className="text-warning">{t("doubtful")}</p>}
            {data.lists.stale.length > 0 && <p className="text-warning">{t("staleLists", { bots: format.list(data.lists.stale) })}</p>}
          </div>
          <FigureRow className="grid-cols-1 @md/main:grid-cols-2 @3xl/main:grid-cols-3">
            {WEEK_FIGURES.map((name) => (
              <Figure key={name} label={nameOf(name)} value={<Value count={data.week.sum(name)} w={w} />} note={<>{noteOf(name, data, w)} {open(name)}</>} />
            ))}
          </FigureRow>
          {data.charts.map(({ group, days }) => days.length > 0 && (
            <div key={group} className="grid grid-cols-1 min-w-0 gap-2">
              <h3 className="text-sm font-medium">{t(`byDay.${group}`)}</h3>
              {/* A day without a visit has no bar: one at zero would be a number. */}
              <DayBars label={`${t(`byDay.${group}`)}, ${period({ from: data.from, to: data.logs.to })}`} points={days.map((one) => ({ label: day(one.day), value: one.value }))} average={false} />
            </div>
          ))}
          <Rows
            label={t("routes", { days: PERIOD_DAYS })} empty={t("noRoutes")}
            head={[t("column.page"), t("column.opened")]}
            rows={data.routes.map((one) => ({ key: one.path, cells: [<>{one.path}{parts({ live: one.live, search: one.search, training: one.training, errors: one.errors, redirects: one.redirects, hungUp: one.hungUp, unanswered: one.unanswered })}</>, one.opened ? format.number(one.opened) : t(one.unanswered ? "noData" : "notOpened")] }))}
          />
          {data.routesOf > data.routes.length && <p className="text-xs text-muted-foreground">{t("shown", { count: data.routes.length, of: data.routesOf })}</p>}
          <p className="text-xs">{open("bot_pages")}</p>
          <Rows
            label={t("bots", { days: PERIOD_DAYS })} empty={t("noBots")}
            head={[t("column.bot"), t("column.verified")]}
            rows={data.bots.map((one) => ({
              key: one.bot,
              cells: [
                <>{one.bot}<span className="block text-xs text-muted-foreground">{t(`group.${BOTS.find(({ token }) => token === one.bot)?.group ?? "search"}`)}{one.last && ` ${t("lastVisit", { when: at(one.last) })}`}</span>{parts({ unverified: one.unverified, spoofed: one.spoofed })}</>,
                one.verified ? format.number(one.verified) : t("noneShort"),
              ],
            }))}
          />
          <p className="text-xs">{open("bot_requests")}</p>
          <Rows
            label={t("other", { days: PERIOD_DAYS })} empty={t("noData")}
            head={[t("column.what"), t("column.requests")]}
            rows={OTHER_FIGURES.map((name) => ({ key: name, cells: [<>{nameOf(name)}<span className="block text-xs">{open(name)}</span></>, atLeast(data.month.sum(name))] }))}
          />
          <Explain>
            <p>{t("fresh", { when: day(data.logs.to), given: at(data.logs.receivedAt) })} {t("week", { period: period(data.week) })} {t("lastDay")}</p>
            {data.missing.length > 0 && <p>{t("missing", { days: format.list(data.missing.map(period)) })}</p>}
            {data.quiet.length > 0 && <p>{t("quiet", { days: format.list(data.quiet.map(period)) })}</p>}
            {data.charts.some(({ days }) => days.length > 0) && <p>{t("chartDays")}</p>}
            <p>{t("lowerBound")}{data.month.sum("unanswered") > 0 && ` ${t("unanswered", { count: data.month.sum("unanswered") })}`}</p>
            {data.isDoubtful && <p>{t("doubtfulWhy")}</p>}
            <p>{t("botsNote")}</p>
            <p>{t("otherNote")}{data.lists.readAt && ` ${t("lists", { when: at(data.lists.readAt) })}`}</p>
          </Explain>
        </div>
      )}
      {figure && <Sheet {...{ figure, data, back, w }} />}
    </Panel>
  );
}

const Value = ({ count, w }: { count: number; w: Words }) => <span className={count ? undefined : "text-base text-text-secondary"}>{w.atLeast(count)}</span>;

/** The seven days before, with how many days of each the logs hold. */
function noteOf(name: BotFigure, { week, before }: BotVisits, { t, atLeast }: Words) {
  const base = ["bot_errors", "bot_redirects", "bot_hung_up"].includes(name) ? `${t("ofPages", { count: week.sum("asked") })} ` : "";
  return `${base}${t("daysOf", { count: week.days, of: week.of })} ${beforeText(name, before, { t, atLeast })}`;
}
const beforeText = (name: BotFigure, before: BotVisits["before"], { t, atLeast }: Pick<Words, "t" | "atLeast">) => t("before", { value: before.days ? `${atLeast(before.sum(name))} (${t("daysShort", { count: before.days, of: before.of })})` : t("noData") });

/** What a figure means and the newest visits behind it. */
function Sheet({ figure, data, back, w }: { figure: BotFigure; data: BotVisits | null; back: string; w: Words }) {
  const { t, period, at } = w;
  const part = data && (isOfWeek(figure) ? data.week : data.month);
  return (
    <FigureSheet
      metric={figure} back={back} measured={data && at(data.logs.receivedAt)} value={part && w.atLeast(part.sum(figure))} note={data ? t("lowerBound") : t("unknown")}
      of={part ? `${t("sheet.of", { period: period(part) })} ${t("daysOf", { count: part.days, of: part.of })}` : t("noData")}
      reference={data && isOfWeek(figure) ? beforeText(figure, data.before, w) : undefined}
    >
      <Rows
        isTitled={false} label={t("sheet.rows")} empty={t("none")} head={[t("sheet.visit"), t("column.bot"), t("sheet.status")]}
        rows={(data?.rows ?? []).map((one) => ({ key: one.hash, cells: [<>{one.path}<span className="block text-xs text-muted-foreground">{at(one.at)}</span></>, one.bot, one.status === null ? t("noData") : String(one.status)] }))}
      />
      {data && part && part.sum(figure) > data.rows.length && <p className="text-xs text-muted-foreground">{t("shown", { count: data.rows.length, of: part.sum(figure) })}</p>}
    </FigureSheet>
  );
}
