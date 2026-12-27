import { cn } from "cn";
import Link from "next/link";
import { z } from "zod";
import { Gauge } from "@/components/gauge";
import { Ledger } from "@/components/ledger";
import { LinkChip } from "@/components/link-chip";
import { SectionTabs } from "@/components/section-tabs";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { code } from "@/platform/db/question-kinds";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Closed } from "@/platform/shell/explain";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import type { Analysis as Data, Mention } from "../analysis/page";
import type { Format, Shown, T } from "./analysis";
import { Pages, ROWS } from "./claims";
import { type Corrected, DomainType } from "./corrections";

export const DOMAINS = 20;
const LIST = "domains-list";
/** Narrow: a row is one block, its parts under each other. The roles keep it a table for a screen reader. */
const STACKED = "@max-3xl:block @max-3xl:h-auto @max-3xl:min-w-0 @max-3xl:py-0 @max-3xl:whitespace-normal";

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

/** Whom the answers to buying questions cite: how often it is us, then every other website. */
export function Sources({ data: { domains: { all, own, rows } }, id: siteId, corrected, here, search, phase, measuredAt, language, t }: Shown & { corrected: Corrected }) {
  const { list, sites, host } = CITED.parse(search);
  const tab = list ?? (all.some(TABS.places) ? "places" : "all");
  const shown = all.filter(TABS[tab]).toSorted((a, b) => without(b) - without(a) || b.answers - a.answers);
  const pages = Math.max(1, Math.ceil(shown.length / ROWS));
  const page = Math.min(sites, pages);
  const path = (at: { list?: string; sites?: number; host?: string }) => {
    const query = new URLSearchParams(Object.entries(at).flatMap(([key, value]) => (value && value !== 1 ? [[key, `${value}`]] : []))).toString();
    return `${here}${query && `?${query}`}`;
  };
  // The most cited is named only when no other website, ours among them, is cited as often.
  const [first, second] = all;
  const top = first && first.answers > Math.max(second?.answers ?? 0, own.cited) ? first.host : null;
  // That nobody cites it, or who is cited most, takes more than one question and more than one assistant to say (U.1).
  const isEnough = new Set(rows.map(({ one }) => one.questionId)).size > 1 && new Set(rows.map(({ one }) => one.platform)).size > 1;
  const says = phase ? t(`score.conclusion.${phase}`) : !own.of ? t("analysis.cites.none") : !own.cited && !isEnough ? t("analysis.cites.few") : [t(own.cited ? "analysis.cites.known" : "analysis.cites.never", { hits: own.cited, of: own.of }), isEnough && top && t("analysis.cites.top", { host: top })].filter(Boolean).join(" ");
  const opened = all.find((one) => one.host === host && !one.rival);
  const share = (name: "cited" | "named", hits: number, of: number) => <span className="grid gap-1.5"><span className="@max-3xl:hidden">{t("analysis.fraction", { hits, of })}</span><span className="@3xl:hidden">{t(`analysis.cites.${name}`, { hits, of })}</span><Gauge value={hits} of={of} /></span>;
  return (
    <section className="grid min-w-0 grid-cols-1 gap-6">
      <div className="grid gap-2">
        <h2 className="max-w-4xl text-2xl font-medium text-balance [overflow-wrap:anywhere]" data-testid="conclusion">{says}</h2>
        {!phase && (own.cited > 0 || isEnough) && <Gauge value={own.cited} of={own.of} className="max-w-4xl" />}
        {own.of > 0 && <p className="text-xs text-muted-foreground"><FigureLink metric="domain_answers" href={`${here}?figure=domain_answers`} /></p>}
      </div>
      {!phase && isEnough && !own.cited && !all.length && <p className="text-sm text-text-secondary">{t("analysis.noSources")}</p>}
      {all.length > 0 && (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          <SectionTabs label={t("analysis.cites.label")} current={path({ list: tab })} tabs={NAMES.map((of) => ({ href: path({ list: of }), label: t(`analysis.cites.tabs.${of}`), count: all.filter(TABS[of]).length }))} />
          {page === 1 && shown.length > 0 && without(shown[0]) > 0 && <p className="text-xs text-muted-foreground">{t("analysis.cites.order")}</p>}
          <div id={LIST} tabIndex={-1} data-testid="domains" className="min-w-0">
            {!shown.length ? (
              <p className="py-3 text-sm text-text-secondary">{t("analysis.cites.empty")}</p>
            ) : (
              <Table role="table" aria-label={t("analysis.cites.label")}>
                <TableHeader className="@max-3xl:hidden">
                  <TableRow>
                    <TableHead scope="col" className="w-full">{t("analysis.cites.site")}</TableHead>
                    <TableHead scope="col" className="min-w-32">{t("analysis.cites.inAnswers")}</TableHead>
                    <TableHead scope="col" className="min-w-32">{t("analysis.cites.withFirm")}</TableHead>
                    <TableHead scope="col">{t("analysis.cites.kind")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody role="rowgroup" className="@max-3xl:block">
                  {shown.slice((page - 1) * ROWS, page * ROWS).map((one) => (
                    <TableRow key={one.host} role="row" className="@max-3xl:grid @max-3xl:gap-2 @max-3xl:py-3">
                      <TableHead scope="row" role="rowheader" className={cn(STACKED, "font-normal")}><LinkChip href={`https://${one.host}/`} newTab={t("register.newTab")}>{one.host}</LinkChip></TableHead>
                      <TableCell role="cell" className={STACKED}>{share("cited", one.answers, own.of)}</TableCell>
                      <TableCell role="cell" className={STACKED}>{one.placed ? share("named", one.named, one.placed) : <span className="text-text-secondary"><span className="@3xl:hidden">{t("analysis.cites.withFirm")}: </span>{t("tools.noData")}</span>}</TableCell>
                      <TableCell role="cell" className={STACKED}>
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
      <Link href={`/sites/${siteId}/profile`} className="justify-self-start text-sm underline underline-offset-4">{t("analysis.cites.choose")}</Link>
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
