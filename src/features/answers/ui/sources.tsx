import { cn } from "cn";
import Link from "next/link";
import { z } from "zod";
import { Ledger } from "@/components/ledger";
import { LinkChip } from "@/components/link-chip";
import { Panel } from "@/components/panel";
import { RankBars, rankRows } from "@/components/rank-bars";
import { SectionTabs } from "@/components/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { code } from "@/platform/db/question-kinds";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Conclusion, NumberLink, ShareBar } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import type { Analysis as Data, Mention } from "../analysis/page";
import type { Format, Shown, T } from "./analysis";
import { isBroad } from "./answer-funnel";
import { Pages, STACKED } from "./claims";
import { type Corrected, DomainType } from "./corrections";

export const DOMAINS = 20;
const LIST = "domains-list";

type Domain = Data["domains"]["all"][number];
const TABS = {
  places: ({ rival }) => !rival,
  rivals: ({ rival }) => !!rival,
  all: () => true,
} satisfies Record<string, (domain: Domain) => boolean>;
const NAMES = Object.keys(TABS) as (keyof typeof TABS)[];
const CITED = z.object({ list: z.enum(NAMES).optional().catch(undefined), sites: z.coerce.number().int().min(1).catch(1), host: z.string().max(253).optional().catch(undefined) });

export const kindOf = ({ rival, type }: Domain, t: T) => (rival ? t("analysis.rival", { name: rival }) : t(type ? `analysis.types.${type}` : "analysis.untyped"));

/** Answers that cite the place and are known not to name the firm. An answer that nobody read is not one of them. */
const without = ({ placed, named }: Domain) => placed - named;

/** Websites in the picture, and in the table under it on one page: together they stay short enough to be seen at once. */
const TOP = 10;
const ROWS = 15;

/** That nobody cites it, or who is cited most, takes more than one question and more than one assistant to say (U.1). */
const isEnough = ({ domains: { rows } }: Pick<Data, "domains">) => isBroad(rows.map(({ one }) => one));

/** Whom the answers to buying questions cite: how often it is us, the websites cited most, then every other website. */
export function Sources({ data, id: siteId, corrected, here, search, phase, under, next, measuredAt, language, t }: Shown & { corrected: Corrected }) {
  const { domains: { all, own, rows }, report: { us } } = data;
  const { list, sites, host } = CITED.parse(search);
  const tab = list ?? (all.some(TABS.places) ? "places" : "all");
  const shown = all.filter(TABS[tab]).toSorted((a, b) => without(b) - without(a) || b.answers - a.answers);
  const pages = Math.max(1, Math.ceil(shown.length / ROWS));
  const page = Math.min(sites, pages);
  const path = (at: { list?: string; sites?: number; host?: string }) => {
    const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => (value && value !== 1 ? [[key, `${value}`]] : []))).toString();
    return `${here}${query && `?${query}`}`;
  };
  const enough = isEnough(data);
  const says = phase ? `score.conclusion.${phase}` as const : !own.of ? "analysis.cites.none" as const : own.cited ? "analysis.cites.known" as const : enough ? "analysis.cites.never" as const : "analysis.cites.few" as const;
  const top = phase || !enough ? [] : rankRows([
    // That ours is not cited is said above; no bar repeats it.
    ...(own.cited ? [{ key: us.host, name: us.host, count: own.cited, own: t("analysis.ownSite") }] : []),
    ...all.map((one) => ({ key: one.host, name: one.host, count: one.answers, detail: one.placed ? t("analysis.cites.there", { hits: one.named, of: one.placed }) : undefined })),
  ]).slice(0, TOP).map((one) => ({ ...one, text: t("analysis.fraction", { hits: one.count, of: own.of }) }));
  const opened = all.find((one) => one.host === host && !one.rival);
  return (
    <section className="grid min-w-0 grid-cols-1 gap-10">
      <div className="grid gap-3">
        <Conclusion>{t(says, { hits: own.cited, of: own.of })}</Conclusion>
        {under}
        {!phase && enough && !own.cited && !all.length && <p className="text-sm text-text-secondary">{t("analysis.noSources")}</p>}
      </div>
      {top.length > 0 && <Panel variant="plain" title={t("analysis.cites.sources")} data-testid="top-sources"><RankBars label={t("analysis.cites.sources")} items={top} emptyNote={t("analysis.noSources")} /></Panel>}
      {all.length > 0 && (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <SectionTabs label={t("analysis.cites.label")} current={path({ list: tab })} tabs={NAMES.map((of) => ({ href: path({ list: of }), label: t(`analysis.cites.tabs.${of}`), count: all.filter(TABS[of]).length }))} />
          <div id={LIST} tabIndex={-1} data-testid="domains" className="min-w-0">
            {!shown.length ? (
              <p className="py-3 text-sm text-text-secondary">{t("analysis.cites.empty")}</p>
            ) : (
              <Table role="table" aria-label={t("analysis.cites.label")}>
                <TableHeader className="@max-3xl:hidden">
                  <TableRow>
                    <TableHead scope="col" className="w-full">{t("analysis.cites.site")}</TableHead>
                    <TableHead scope="col" className="text-right">{t("analysis.cites.inAnswers")}</TableHead>
                    <TableHead scope="col" className="min-w-40">{t("analysis.cites.withFirm")}</TableHead>
                    <TableHead scope="col">{t("analysis.cites.kind")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody role="rowgroup" className="@max-3xl:block">
                  {shown.slice((page - 1) * ROWS, page * ROWS).map((one) => (
                    <TableRow key={one.host} role="row" className="@max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:gap-x-4 @max-3xl:gap-y-1.5 @max-3xl:py-3">
                      <TableHead scope="row" role="rowheader" className={cn(STACKED, "font-normal")}><LinkChip href={`https://${one.host}/`} newTab={t("register.newTab")}>{one.host}</LinkChip></TableHead>
                      <TableCell role="cell" className={cn(STACKED, "text-right @max-3xl:order-3 @max-3xl:col-span-2")}><span className="@max-3xl:hidden">{t("analysis.fraction", { hits: one.answers, of: own.of })}</span><span className="@3xl:hidden">{t("analysis.cites.cited", { hits: one.answers, of: own.of })}</span></TableCell>
                      <TableCell role="cell" className={cn(STACKED, "@max-3xl:order-4 @max-3xl:col-span-2")}>{one.placed ? <span className="grid gap-1.5 @3xl:grid-cols-[3.5rem_minmax(0,1fr)] @3xl:items-center"><span className="@max-3xl:hidden">{t("analysis.fraction", { hits: one.named, of: one.placed })}</span><span className="@3xl:hidden">{t("analysis.cites.named", { hits: one.named, of: one.placed })}</span><ShareBar value={one.named} of={one.placed} /></span> : <span className="text-text-secondary"><span className="@3xl:hidden">{t("analysis.cites.withFirm")}: </span>{t("tools.noData")}</span>}</TableCell>
                      <TableCell role="cell" className={cn(STACKED, "@max-3xl:order-2")}>
                        {one.rival ? (
                          <Badge variant="secondary">{kindOf(one, t)}</Badge>
                        ) : (
                          <Link id={`read-${one.host}`} href={path({ list, sites: page, host: one.host })} scroll={false} aria-label={`${kindOf(one, t)}. ${t("analysis.typeOf", { host: one.host })}`} className="inline-flex min-h-6 items-center underline underline-offset-4"><Badge variant="outline" className="underline">{kindOf(one, t)}</Badge></Link>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
          <Pages page={page} pages={pages} to={(number) => path({ list, sites: number })} t={t} />
        </div>
      )}
      <Link href={`/sites/${siteId}/profile`} className="inline-flex min-h-6 items-center justify-self-start text-sm underline underline-offset-4">{t("analysis.cites.choose")}</Link>
      {next}
      {opened && (
        <AddressSheet key={opened.host} id={opened.host} list={LIST} name={opened.host} title={opened.host} about={t("analysis.sourcesHelp")} back={path({ list, sites: page })}>
          <DomainType siteId={siteId} host={opened.host} type={opened.type} corrected={corrected} />
          <ul className="grid gap-1 text-sm text-text-secondary">
            <li>{t("analysis.cites.cited", { hits: opened.answers, of: own.of })}</li>
            {opened.placed > 0 && <li>{t("analysis.cites.named", { hits: opened.named, of: opened.placed })}</li>}
          </ul>
        </AddressSheet>
      )}
      {search.figure === "domain_answers" && own.of > 0 && (
        <FigureSheet metric="domain_answers" value={t("analysis.ownCited", own)} note={own.found > 0 && t("analysis.ownFound", { count: own.found })} of={t("analysis.countedIn.answers", { count: `${own.of}` })} measured={measuredAt} back={here}>
          <ul className="grid">
            {rows.map(({ one, hosts }) => (
              <li key={one.id} className="grid gap-1 border-b border-border py-2 text-sm [overflow-wrap:anywhere]">
                <Link href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="underline underline-offset-4">{code(one.position)} <span lang={language}>{one.question}</span></Link>
                <span className="text-xs text-muted-foreground">{t(`answers.platform.${one.platform}`)}, {t("analysis.answerNumber", { number: one.repetition })}</span>
                <span>{hosts.length ? hosts.join(", ") : t("audit.nothing")}</span>
              </li>
            ))}
          </ul>
        </FigureSheet>
      )}
    </section>
  );
}

/** What explains the numbers of this view. */
export function SourceNotes({ data: { domains: { own }, measured }, here, t }: Shown) {
  const [name, value] = [t("metrics.domain_answers.name"), t("analysis.fraction", { hits: own.cited, of: own.of })];
  return (
    <>
      {own.of > 0 && <p>{name}: <NumberLink metric="domain_answers" href={`${here}?figure=domain_answers`} label={name} value={value} /></p>}
      <p>{t("metrics.domain_answers.what")} {t("analysis.cites.order")}</p>
      {measured.run.kind === "point_zero" && <p>{t("analysis.noReference")}</p>}
    </>
  );
}

/** What the provider's database says, apart from our own measurement: it counts words in answers it once collected. */
export function Database({ mentions, country, t, format, timeZone }: { mentions: Mention[]; country: string; t: T; format: Format; timeZone: string }) {
  if (!mentions.length) return null;
  const when = format.dateTime(new Date(Math.min(...mentions.map(({ at }) => at.getTime()))), { dateStyle: "medium", timeZone });
  return (
    <Closed title={t("analysis.cites.database")} count={mentions.length}>
      <p className="max-w-[56ch] text-xs text-muted-foreground">{t("metrics.database_mentions.what")} {t("analysis.databaseHelp", { when, country })}</p>
      <div className="grid gap-8" data-testid="database">
        {mentions.map((one) => {
          const [part, platform] = one.part.split(" ") as ["named" | "compared" | "sources" | "search_results", "google" | "chat_gpt"];
          return (
            <section key={one.part} className="grid gap-1">
              <h3 className="text-sm font-medium">{t(`analysis.parts.${part}`, { about: one.about, platform: t(`analysis.databases.${platform}`) })}</h3>
              {one.state === "found" ? <Ledger rows={one.rows.map(({ key, mentions: count }) => ({ key, label: <span className="[overflow-wrap:anywhere]">{key}</span>, value: format.number(count) }))} /> : <p className="text-sm text-text-secondary">{t(`analysis.partState.${one.state}`)}</p>}
            </section>
          );
        })}
      </div>
    </Closed>
  );
}
