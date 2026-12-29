import Link from "next/link";
import { Facts } from "@/components/facts";
import { LinkChip } from "@/components/link-chip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { addDays } from "@/lib/days";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { daysBehind, VALUE_DAYS } from "../history";
import { resultsOf } from "../results";
import { topicsOf } from "../topics";
import type { Clicks, Followed } from "../view";
import { AttachTopic, StopButton } from "./phrase-controls";
import { about, Change, countOf, gapText, lastText, spanText, valueText } from "./phrase-table";
import type { Words } from "./words";

const none = (text: string) => <p className="text-text-secondary">{text}</p>;
const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

/** One phrase: where it stands and since when, who is above, which page of ours, what else Google shows, and the days it rests on. */
export async function PhraseSheet({ siteId, zone, today, phrase: one, clicks, back, pageHref, words: w }: { siteId: string; zone: string; today: string; phrase: Followed; clicks: Clicks; back: string; pageHref: (url: string) => string; words: Words }) {
  const { t, format, day, baseline } = w;
  const [results, topics] = await Promise.all([withoutQueryValues(resultsOf(siteId, one)), withoutQueryValues(topicsOf(siteId))]);
  const { above = null, pack = "unknown", overview = null } = results ?? {};
  const page = (url: string) => <Link href={pageHref(url)} scroll={false} className={link}>{url}</Link>;
  const lastDay = one.last && day(one.last.day);
  return (
    <AddressSheet key={one.id} id={`phrase-${one.id}`} list="positions-list" name={one.text} title={one.text} about={[t(`positions.purposes.${one.purpose}`), about(one, w), one.city ?? t("positions.country"), t("positions.phone"), ...(one.isFixed ? [t("positions.core")] : [])].join(" · ")} back={back}>
      <Facts
        items={[
          { key: "value", label: t("metrics.phrase_position.name"), value: <>{valueText(one, w)}<span className="block text-xs text-muted-foreground">{spanText(one, w)}</span><span className="block text-xs text-muted-foreground">{lastText(one, w)}</span><span className="block text-xs text-muted-foreground"><Change phrase={one} words={w} /></span></>, wide: true },
          { key: "baseline", label: t("figure.reference"), value: one.baseline ? baseline(one.baseline) : t("positions.reference.none"), wide: true },
          { key: "page", label: t("positions.sheet.page"), value: one.last?.url ? page(one.last.url) : t(one.last ? "positions.sheet.notFound" : "audit.noData"), wide: true },
          { key: "pack", label: t("positions.sheet.pack"), value: <>{t(`positions.pack.${pack}`)}{one.last?.inPack && pack !== "ours" && <span className="block text-xs text-muted-foreground">{t("positions.inPack")}</span>}</> },
          { key: "overview", label: t("positions.sheet.overview"), value: overview ? t(`positions.overview.${overview.by}.${overview.isShown ? "shown" : "none"}`, { when: format.dateTime(overview.at, { dateStyle: "medium", timeZone: zone }) }) : t("positions.overview.unknown") },
          ...(clicks ? (["impressions", "clicks"] as const).map((key) => ({ key, label: t(`metrics.phrase_${key}.name`), value: <>{countOf(one, clicks, key, w)}<span className="block text-xs text-muted-foreground">{t("positions.clicks.period", { from: day(clicks.from), to: day(clicks.to) })}</span></> })) : []),
        ]}
      />
      {one.gap && <p className="text-sm">{gapText(one, w)}</p>}
      {one.rivals && (
        <section className="grid gap-2 text-sm" data-testid="rivals">
          <h3 className="font-medium">{t("positions.rivals.title")}</h3>
          <p>{t(`positions.rivals.${one.rivals.how}`, { count: one.rivals.days })}</p>
          <ul className="grid gap-1">{one.rivals.pages.map((url) => <li key={url}>{page(url)}</li>)}</ul>
        </section>
      )}
      <section className="grid gap-2 text-sm" data-testid="above">
        <h3 className="font-medium">{t(one.last?.rank ? "positions.sheet.above" : "positions.sheet.firstTen")}</h3>
        {lastDay && <p className="text-xs text-muted-foreground">{t("positions.sheet.asOf", { when: lastDay })}</p>}
        {!above ? none(t(one.last ? "positions.sheet.gone" : "positions.notYet")) : above.length ? (
          <ol className="grid gap-1.5">
            {above.map(({ rank, url }) => <li key={`${rank} ${url}`} className="flex min-w-0 items-center gap-1"><span className="w-6 shrink-0 text-right text-muted-foreground tabular-nums">{rank}</span><LinkChip href={url} newTab={t("register.newTab")}>{url}</LinkChip></li>)}
          </ol>
        ) : none(t("positions.sheet.nobody"))}
        <p><Link href={`/sites/${siteId}/competitors`} className={link}>{t("competitors.see")}</Link></p>
      </section>
      <section className="grid gap-2 text-sm" data-testid="phrase-topic">
        <h3 className="font-medium">{t("positions.topic.title")}</h3>
        <p>{one.topic ? <Link href={`/sites/${siteId}/questions?topic=${one.topicId}`} className={link}>{one.topic}</Link> : t("positions.topic.none")}</p>
        {topics.length ? <AttachTopic siteId={siteId} id={one.id} topicId={one.topicId} topics={topics} /> : none(t("positions.topic.empty"))}
      </section>
      <PhraseDays phrase={one} today={today} words={w} />
      {!one.isFixed && <div className="-ml-3"><StopButton siteId={siteId} id={one.id} text={one.text} /></div>}
    </AddressSheet>
  );
}

/** The readings of a phrase from the last four weeks: what each gave and whether it counts. */
export function PhraseDays({ phrase: one, today, words: w }: { phrase: Followed; today: string; words: Words }) {
  const { t, day, reading } = w;
  const counted = new Set(daysBehind(one.read, today).map((read) => read.day));
  const rows = one.days.filter((read) => read.day > addDays(today, -VALUE_DAYS)).reverse();
  return (
    <section className="grid gap-2 text-sm" data-testid="phrase-days">
      <h3 className="font-medium">{t("positions.sheet.days")}</h3>
      <p className="text-xs text-muted-foreground">{t("positions.sheet.daysAbout")}</p>
      {!rows.length ? none(one.last ? valueText(one, w) : t("positions.notYet")) : (
        <Table aria-label={t("positions.sheet.days")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("positions.sheet.day")}</TableHead>
              <TableHead scope="col" className="w-full">{t("positions.sheet.reading")}</TableHead>
              <TableHead scope="col">{t("positions.sheet.counts")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((read) => (
              <TableRow key={read.day}>
                <TableHead scope="row" className="h-auto py-2 align-top text-sm font-normal text-foreground">{day(read.day)}</TableHead>
                <TableCell className="py-2 align-top whitespace-normal">{read.problem ? t("positions.sheet.failed", { reason: reasonText(t, read.problem) }) : reading(read)}</TableCell>
                <TableCell className="py-2 align-top">{t(counted.has(read.day) ? "positions.sheet.yes" : "positions.sheet.no")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
