import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { FormMessage } from "@/components/form-message";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { rangeOf } from "@/lib/ranges";
import { withoutQueryValues } from "@/platform/db/client";
import { PLACES_READ } from "@/platform/db/schema";
import { reasonText } from "@/platform/providers/reasons";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import type { PositionFigure } from "../metrics";
import { candidates, shortList } from "../propose";
import { DAYS_NEEDED, type Followed, positionsOf } from "../view";
import { AddPhrase, Chooser, ProposeButton, StopButton } from "./phrase-controls";

/**
 * Where the website stands in Google for the phrases a person chose. `choose`: the list to choose from is open; `partial`, when
 * one of its sources did not answer.
 */
export async function Positions({ siteId, figure, choose }: { siteId: string; figure?: PositionFigure; choose?: "1" | "partial" }) {
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(positionsOf(siteId))]);
  if (!now) return null;
  const { phrases, today } = now;
  const day = (value: string) => format.dateTime(new Date(`${value}T12:00:00Z`), { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const known = phrases.length || choose ? shortList(await withoutQueryValues(candidates(siteId))) : { list: [], more: 0 };
  const about = (one: { origin: Followed["origin"]; service: string | null }) => [one.service, t(`positions.origins.${one.origin}`)].filter(Boolean).join(" · ");
  if (choose)
    return (
      <Panel variant="plain" title={t("positions.choose.title")} description={t(phrases.length ? "positions.choose.later" : "positions.choose.about")} data-testid="phrase-chooser">
        <div className="grid grid-cols-1 min-w-0 gap-4">
          <FormMessage error={choose === "partial" ? t("positions.choose.partial") : null} />
          {known.more > 0 && <p className="text-sm text-text-secondary">{t("positions.choose.more", { count: known.more })}</p>}
          {known.list.length ? <Chooser siteId={siteId} followed={phrases.length} list={known.list.map((one) => ({ id: one.id, text: one.text, purpose: one.purpose, about: about(one) }))} /> : <EmptyState headingLevel={3} title={t("positions.choose.none")} description={t("positions.choose.noneHelp")} action={<Link href={`/sites/${siteId}/google`} className={buttonVariants({ variant: "secondary" })}>{t("positions.choose.back")}</Link>} />}
        </div>
      </Panel>
    );
  const read = phrases.filter(({ last }) => last?.day === today).length;
  const href = (metric: PositionFigure) => `/sites/${siteId}/google?figure=${metric}`;
  /** Where fewer than 20 places were given, the absence is known only that far. */
  const range = ({ last }: Followed) => {
    if (!last) return t("audit.noData");
    return last.rank === null && last.depth! < PLACES_READ ? t("positions.notInFirst", { depth: last.depth! }) : t(`audit.range.${rangeOf(last.rank)}`);
  };
  const gapOf = ({ gap }: Followed) => gap && t(gap.depth === null ? "positions.gap" : "positions.gapDepth", { when: day(gap.day), reason: reasonText(t, gap.problem!), depth: gap.depth ?? 0 });
  return (
    <Panel variant="plain" title={t("positions.title")} description={t("positions.about")} data-testid="positions">
      {!phrases.length ? (
        <EmptyState headingLevel={3} title={t("positions.empty")} description={t("positions.emptyHelp")} action={<ProposeButton siteId={siteId} primary />} />
      ) : (
        <div className="grid grid-cols-1 min-w-0 gap-5">
          <p className="text-sm" data-testid="phrases-read">
            {t("positions.readToday", { count: read, all: phrases.length })} <FigureLink metric="phrases_read" href={href("phrases_read")} />
          </p>
          <p className="max-w-2xl text-sm text-text-secondary">
            {t("positions.single", { days: DAYS_NEEDED })} <FigureLink metric="phrase_position" href={href("phrase_position")} />
          </p>
          <Table aria-label={t("positions.title")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-1/2">{t("positions.phrase")}</TableHead>
                <TableHead scope="col" className="w-1/2">{t("positions.place")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {phrases.map((one) => (
                <TableRow key={one.id}>
                  <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">
                    {one.text}
                    <span className="block text-xs text-muted-foreground">{[t(`positions.purposes.${one.purpose}`), about(one), one.city ?? t("positions.country")].join(" · ")}</span>
                    {/* Under the phrase: a column of its own does not fit a phone. */}
                    {one.isFixed ? <span className="block pt-1 text-xs text-muted-foreground">{t("positions.core")}</span> : <span className="-ml-3 block pt-1"><StopButton siteId={siteId} id={one.id} text={one.text} /></span>}
                  </TableHead>
                  <TableCell className="py-2 align-top whitespace-normal">
                    {range(one)}
                    <span className="grid gap-0.5 text-xs text-muted-foreground">
                      {one.last && <span>{day(one.last.day)}</span>}
                      {one.last?.url && <span className="[overflow-wrap:anywhere]">{one.last.url}</span>}
                      {one.last?.inPack && <span>{t("positions.inPack")}</span>}
                      {one.gap ? <span>{gapOf(one)}</span> : !one.last && <span>{t("positions.notYet")}</span>}
                      {one.days < DAYS_NEEDED && <span>{t("positions.collected", { count: one.days, of: DAYS_NEEDED })}</span>}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <section className="grid grid-cols-1 max-w-2xl gap-3">
            <h3 className="text-sm font-medium">{t("positions.add.title")}</h3>
            <p className="text-sm text-text-secondary">{t("positions.add.about")}</p>
            <AddPhrase siteId={siteId} list={known.list.map((one) => ({ id: one.id, text: one.text, purpose: one.purpose, about: about(one) }))} />
          </section>
        </div>
      )}
      {figure && (
        <FigureSheet metric={figure} back={`/sites/${siteId}/google`} of={t("positions.sheet.of", { count: phrases.length })} reference={t("positions.single", { days: DAYS_NEEDED })} measured={phrases.flatMap(({ last }) => last?.day ?? []).sort().map(day).at(-1) ?? null}
          {...(figure === "phrases_read" && { value: phrases.length ? t("positions.readToday", { count: read, all: phrases.length }) : null })}>
          <Table aria-label={t("figure.rows")}>
            <TableHeader>
              <TableRow>
                <TableHead scope="col" className="w-full">{t("positions.phrase")}</TableHead>
                <TableHead scope="col">{t("positions.place")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {phrases.map((one) => (
                <TableRow key={one.id}>
                  <TableHead scope="row" className="h-auto min-w-32 py-2 align-top text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]">{one.text}</TableHead>
                  <TableCell className="py-2 align-top whitespace-normal">
                    {one.last?.rank ? t("positions.sheet.place", { rank: one.last.rank }) : range(one)}
                    <span className="block text-xs text-muted-foreground">{one.last ? day(one.last.day) : (gapOf(one) ?? t("positions.notYet"))}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </FigureSheet>
      )}
    </Panel>
  );
}
