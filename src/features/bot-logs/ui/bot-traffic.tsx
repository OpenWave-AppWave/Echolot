import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { DayBars } from "@/components/day-bars";
import { Figure } from "@/components/figure";
import { Panel } from "@/components/panel";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { StatusLine } from "@/components/status-line";
import { NumberLink, WhereFrom } from "@/platform/shell/calm";
import { Explain } from "@/platform/shell/explain";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { BOTS } from "../bots";
import { type BotFigure, OTHER_FIGURES, WEEK_FIGURES } from "../metrics";
import { type BotVisits, botVisits, isOfWeek, liveSource, PERIOD_DAYS, WEEK_DAYS } from "../view";
import { wordsOf } from "./words";

type Words = Awaited<ReturnType<typeof wordsOf>>;

const link = "underline underline-offset-4";
/** The large figure of the first view; it stands in no table under it. */
const LARGE = "bot_live_visits";
const toCard = (siteId: string) => `/sites/${siteId}/connect?open=logs#logs`;
const readBots = async (siteId: string, figure?: BotFigure) => {
  const [data, source, [about]] = await withoutQueryValues(Promise.all([botVisits(siteId, figure), liveSource(siteId), db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId))]));
  return { data, source, w: await wordsOf(about?.timeZone ?? "UTC") };
};

/** A day without a visit has no bar: one at zero would be a number. */
const Days = ({ label, data, days, w }: { label: string; data: BotVisits; days: BotVisits["charts"][number]["days"]; w: Words }) => (
  <DayBars label={`${label}, ${w.period({ from: data.from, to: data.logs.to })}`} points={days.map((one) => ({ label: w.day(one.day), value: one.value }))} average={false} />
);

/** What the traffic page says first of the logs: how often an assistant opened a page in seven days, what is wrong with an old number, and the days as a picture. */
export async function logsAtOnce(siteId: string) {
  const [t, { data, source, w }] = await Promise.all([getTranslations(), readBots(siteId)]);
  const label = t("traffic.opened");
  const count = data?.week.sum(LARGE) ?? 0;
  const days = data?.charts.find(({ group }) => group === "live")!.days ?? [];
  const isLost = !data && !!w.trouble(source);
  // Days without a log are not days without visits.
  const isPart = !!data && data.week.days < data.week.of;
  return {
    figure: (
      <Figure
        size="lg" label={label}
        value={data && (
          <NumberLink metric={LARGE} href={`/sites/${siteId}/traffic?figure=${LARGE}`} label={label} value={w.atLeast(count)}>
            {/* None seen is no zero. */}
            {count ? <span className="whitespace-normal">{isPart ? w.atLeast(count) : w.format.number(count)}</span> : <span className="text-base whitespace-normal text-text-secondary">{w.atLeast(count)}</span>}
          </NumberLink>
        )}
        note={data ? (isPart ? w.t("daysOf", { count: data.week.days, of: data.week.of }) : t("traffic.lastDays", { count: WEEK_DAYS })) : (
          <>
            {source?.heartbeatAt && !isLost ? w.t("connectedNoDay") : (
              <>
                {w.t("noData")}{" "}
                <Link href={toCard(siteId)} className={`inline-flex min-h-6 items-center ${link}`}>
                  {isLost ? <>{t("connections.fix")}<span className="sr-only">: {t("connections.name.logs")}</span></> : <><span aria-hidden>{t("traffic.connectOne")}</span><span className="sr-only">{t("traffic.connectNamed", { name: t("connections.name.logs") })}</span></>}
                </Link>
              </>
            )}
          </>
        )}
      />
    ),
    period: data && w.t("sheet.of", { period: w.period(data.week) }),
    trouble: data && [
      w.trouble(source) && <>{w.trouble(source)} <Link href={toCard(siteId)} className={link}>{w.t("toCard")}</Link></>,
      data.isDoubtful && w.t("doubtful"),
    ].filter(Boolean),
    picture: data && days.length > 0 && (
      <Panel variant="plain" title={label} description={t("traffic.byDay")} data-testid="traffic-picture">
        <Days label={label} data={data} days={days} w={w} />
      </Panel>
    ),
  };
}

/** Which bots read the website, from the logs of its server. Only visits from an address of the bot's owner count as the bot's. `isDrawn`: the days of the assistants stand in the first view. */
export async function BotTraffic({ siteId, figure, help, isDrawn }: { siteId: string; figure?: BotFigure; /** The way to the tutorial, while there are no logs. */ help?: ReactNode; isDrawn?: boolean }) {
  const [all, { data, source, w }] = await Promise.all([getTranslations(), readBots(siteId, figure)]);
  const { t, format, day, at, period, atLeast, nameOf } = w;
  const back = `/sites/${siteId}/traffic?part=bots`;
  const connect = <Link href={toCard(siteId)} className={link}>{t(source ? "toCard" : data ? "addMore" : "toConnect")}</Link>;
  // Of days that are there the first view has said it.
  const trouble = !data && w.trouble(source);
  const silent = trouble && <p className="text-sm text-warning">{trouble}</p>;
  const drawn = data?.charts.filter(({ group, days }) => days.length > 0 && !(isDrawn && group === "live")) ?? [];
  /** Under the name of their row. */
  const parts = (counts: Record<string, number>) => <span className="block text-xs text-muted-foreground empty:hidden">{w.parts(counts)}</span>;
  const hrefOf = (metric: BotFigure) => `/sites/${siteId}/traffic?figure=${metric}`;
  const open = (metric: BotFigure) => <FigureLink metric={metric} href={hrefOf(metric)} />;
  const number = (metric: BotFigure, count: number) => <NumberLink metric={metric} href={hrefOf(metric)} label={nameOf(metric)} value={atLeast(count)} />;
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
            <p>{t("span", { period: period(data.week) })} {connect}</p>
            {(data.isDoubtful || data.lists.stale.length > 0) && <StatusLine tone="stale" items={[data.isDoubtful && t("doubtful"), data.lists.stale.length > 0 && t("staleLists", { bots: format.list(data.lists.stale) })]} />}
          </div>
          <Rows
            isTitled={false} label={t("title")} empty="" head={[all("overview.table.figure"), all("overview.table.now"), all("overview.table.previous")]}
            rows={WEEK_FIGURES.filter((name) => name !== LARGE).map((name) => ({
              key: name,
              cells: [
                <span key="name">{nameOf(name)}{name in OF_PAGES && <span className="block text-xs text-muted-foreground">{t("ofPages", { count: data.week.sum("asked") })}</span>}</span>,
                <span key="now" className="block whitespace-normal @3xl/main:whitespace-nowrap">{number(name, data.week.sum(name))}</span>,
                <span key="before" className="block whitespace-normal @3xl/main:whitespace-nowrap">
                  {data.before.days ? atLeast(data.before.sum(name)) : t("noData")}
                  {data.before.days > 0 && data.before.days < data.before.of && <span className="block text-xs text-muted-foreground">{t("daysShort", { count: data.before.days, of: data.before.of })}</span>}
                </span>,
              ],
            }))}
          />
          {drawn.length > 0 && (
            <Explain isWide label={all("traffic.byDay")}>
              {drawn.map(({ group, days }) => (
                <div key={group} className="grid grid-cols-1 min-w-0 gap-2 pt-2">
                  <h3 className="text-sm font-medium text-foreground">{t(`byDay.${group}`)}</h3>
                  <Days label={t(`byDay.${group}`)} data={data} days={days} w={w} />
                </div>
              ))}
            </Explain>
          )}
          <Rows
            isClosed label={t("routes", { days: PERIOD_DAYS })} empty={t("noRoutes")}
            head={[t("column.page"), t("column.opened")]}
            rows={data.routes.map((one) => ({ key: one.path, cells: [<>{one.path}{parts({ live: one.live, search: one.search, training: one.training, errors: one.errors, redirects: one.redirects, hungUp: one.hungUp, unanswered: one.unanswered })}</>, one.opened ? format.number(one.opened) : t(one.unanswered ? "noData" : "notOpened")] }))}
            note={
              <>
                {data.routesOf > data.routes.length && <p className="text-xs text-muted-foreground">{t("shown", { count: data.routes.length, of: data.routesOf })}</p>}
                <p className="text-xs">{open("bot_pages")}</p>
              </>
            }
          />
          <Rows
            isClosed label={t("bots", { days: PERIOD_DAYS })} empty={t("noBots")}
            head={[t("column.bot"), t("column.verified")]}
            rows={data.bots.map((one) => ({
              key: one.bot,
              cells: [
                <>{one.bot}<span className="block text-xs text-muted-foreground">{t(`group.${BOTS.find(({ token }) => token === one.bot)?.group ?? "search"}`)}{one.last && ` ${t("lastVisit", { when: at(one.last) })}`}</span>{parts({ unverified: one.unverified, spoofed: one.spoofed })}</>,
                one.verified ? format.number(one.verified) : t("noneShort"),
              ],
            }))}
            note={<p className="text-xs">{open("bot_requests")}</p>}
          />
          <Rows
            isClosed label={t("other", { days: PERIOD_DAYS })} empty={t("noData")}
            head={[t("column.what"), t("column.requests")]}
            rows={OTHER_FIGURES.map((name) => ({ key: name, cells: [nameOf(name), number(name, data.month.sum(name))] }))}
          />
          <WhereFrom>
            <p>{t("daysOf", { count: data.week.days, of: data.week.of })}</p>
            <p>{t("fresh", { when: day(data.logs.to), given: at(data.logs.receivedAt) })} {t("week", { period: period(data.week) })} {t("lastDay")}</p>
            {data.missing.length > 0 && <p>{t("missing", { days: format.list(data.missing.map(period)) })}</p>}
            {data.quiet.length > 0 && <p>{t("quiet", { days: format.list(data.quiet.map(period)) })}</p>}
            {data.charts.some(({ days }) => days.length > 0) && <p>{t("chartDays")}</p>}
            <p>{t("lowerBound")}{data.month.sum("unanswered") > 0 && ` ${t("unanswered", { count: data.month.sum("unanswered") })}`}</p>
            {data.isDoubtful && <p>{t("doubtfulWhy")}</p>}
            <p>{t("botsNote")}</p>
            <p>{t("otherNote")}{data.lists.readAt && ` ${t("lists", { when: at(data.lists.readAt) })}`}</p>
          </WhereFrom>
        </div>
      )}
      {figure && <Sheet {...{ figure, data, back, w }} />}
    </Panel>
  );
}

/** Counted among the requests for pages. */
const OF_PAGES = { bot_errors: true, bot_redirects: true, bot_hung_up: true };
/** The seven days before, with how many days of them the logs hold. */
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
