import { eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import { DayBars } from "@/components/day-bars";
import { Panel } from "@/components/panel";
import { dayIn } from "@/lib/days";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import { NumberLink } from "@/platform/shell/calm";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { type Copilot as Data, copilotOf, PERIOD_DAYS } from "../copilot";
import type { CopilotFigure } from "../metrics";
import { CopilotForm } from "./copilot-form";

/** How often Copilot and the answers of Bing cite the website, from the files a member exports: no API gives it. */
export async function Copilot({ siteId, figure }: { siteId: string; figure?: CopilotFigure }) {
  const [about] = await withoutQueryValues(db.select({ host: site.host, basePath: site.basePath, timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)));
  if (!about) return null;
  const [table, t, format, { reports, daily, queries, pages }] = await Promise.all([getTranslations("overview.table"), getTranslations("copilot"), getFormatter(), withoutQueryValues(copilotOf(siteId))]);
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const at = (value: Date) => format.dateTime(value, { dateStyle: "medium", timeZone: about.timeZone });
  const period = (one: { from: string; to: string }) => t("period", { from: day(one.from), to: day(one.to) });
  const sum = (part: NonNullable<Data["daily"]>["before"]) => (part ? `${format.number(part.citations)} (${t("daysOf", { count: part.days, of: PERIOD_DAYS })})` : t("noData"));
  const back = `/sites/${siteId}/traffic?part=bing`;
  const shown = (metric: CopilotFigure, value: number, note: string) => ({
    key: metric,
    cells: [
      <span key="name">{t(`figures.${metric}`)}<span className="block text-xs text-muted-foreground">{note}</span></span>,
      <NumberLink key="value" metric={metric} href={`/sites/${siteId}/traffic?figure=${metric}`} label={t(`figures.${metric}`)} value={format.number(value)} />,
    ],
  });
  const top = (report: "queries" | "pages", data: Data["queries"]) =>
    data && (
      <Rows
        isClosed label={t(`top.${report}`)} empty={t("noRows")}
        head={[t(`column.${report}`), t("citations"), ...(data.top.some(({ share }) => share !== null) ? [t("share")] : [])]}
        rows={data.top.map((one) => ({
          key: one.key,
          cells: [
            one.key,
            <>{format.number(one.citations)}{data.previous && <span className="block text-xs whitespace-normal text-muted-foreground @3xl/main:whitespace-nowrap">{t("fileBefore", { value: one.before === null ? t("noData") : format.number(one.before) })}</span>}</>,
            ...(data.top.some(({ share }) => share !== null) ? [one.share === null ? t("noData") : format.number(one.share / 100, { style: "percent", maximumFractionDigits: 1 })] : []),
          ],
        }))}
        note={<p className="text-xs text-muted-foreground">{period(data)} {t("shown", { count: data.top.length, of: data.count })}{data.previous && ` ${t("previous", { period: period(data.previous) })}`}</p>}
      />
    );
  return (
    <Panel variant="plain" title={t("title")} data-testid="traffic-copilot">
      <div className="grid grid-cols-1 min-w-0 gap-6">
        <ul className="grid max-w-[56ch] gap-1 text-sm" data-testid="copilot-files">
          {reports.map(({ report, last, isLate }) => (
            <li key={report} className="text-text-secondary">
              {t(`report.${report}`)}: {!last ? t("never") : `${t("imported", { when: at(last.at), name: last.name, from: day(last.fromDay), to: day(last.toDay) })}${report === "daily" ? ` ${t("changes", { added: last.added, changed: last.changed })}` : ""}`}{isLate && <span className="text-warning"> {t("late")}</span>}
            </li>
          ))}
        </ul>
        {(daily || pages) && (
          <Rows
            isTitled={false} label={t("title")} empty="" head={[table("figure"), table("now")]}
            rows={[
              ...(daily ? [shown("copilot_citations", daily.now.citations, `${t("daysOf", { count: daily.now.days, of: PERIOD_DAYS })}, ${period(daily)} ${t("before", { value: sum(daily.before) })}`)] : []),
              ...(pages ? [shown("copilot_cited_pages", pages.count, period(pages))] : []),
            ]}
          />
        )}
        {daily && (
          <Explain isWide label={t("byDay")}>
            {/* A day the files do not hold has no bar: one at zero would be a number. */}
            <DayBars label={`${t("byDay")}, ${day(daily.days[0].day)} – ${day(daily.to)}`} points={daily.days.map((one) => ({ label: day(one.day), value: one.citations }))} average={false} />
            <p className="text-xs text-muted-foreground">{t("freshness", { when: at(reports[0].last!.at) })}{daily.missing.length > 0 && ` ${t("missing", { days: format.list(daily.missing.map(day)) })}`}</p>
          </Explain>
        )}
        {top("queries", queries)}
        {top("pages", pages)}
        <Explain isWide label={t("importTitle")}>
          <Explain label={t("how")}><p>{t.rich("about", { link: (words) => <a href="https://www.bing.com/webmasters/" target="_blank" rel="noreferrer" className="underline underline-offset-4">{words}</a> })}</p></Explain>
          <div className="text-foreground"><CopilotForm siteId={siteId} site={`${about.host}${about.basePath}`} today={dayIn(new Date(), about.timeZone)} /></div>
        </Explain>
      </div>
      {figure === "copilot_citations" && (
        <FigureSheet metric={figure} back={back} measured={daily && at(reports[0].last!.at)} value={daily && format.number(daily.now.citations)} of={daily ? period(daily) : t("noData")} reference={daily?.before ? t("before", { value: sum(daily.before) }) : undefined}>
          <Rows isTitled={false} label={t("byDay")} empty={t("noRows")} head={[t("day"), t("citations"), t("pagesOfDay")]} rows={(daily?.days ?? []).map((one) => ({ key: one.day, cells: [day(one.day), format.number(one.citations), one.pages === null ? t("noData") : format.number(one.pages)] }))} />
        </FigureSheet>
      )}
      {figure === "copilot_cited_pages" && (
        <FigureSheet metric={figure} back={back} measured={pages && at(pages.at)} value={pages && format.number(pages.count)} of={pages ? period(pages) : t("noData")} reference={pages?.previous ? `${format.number(pages.previous.count)}, ${period(pages.previous)}` : undefined}>
          <Rows isTitled={false} label={t("top.pages")} empty={t("noRows")} head={[t("column.pages"), t("citations")]} rows={(pages?.top ?? []).map((one) => ({ key: one.key, cells: [one.key, format.number(one.citations)] }))} />
          {pages && <p className="text-xs text-muted-foreground">{t("shown", { count: pages.top.length, of: pages.count })}</p>}
        </FigureSheet>
      )}
    </Panel>
  );
}
