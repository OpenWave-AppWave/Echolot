import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import type { Fraction } from "@/lib/comparison";
import type { Result } from "@/platform/auth/access";
import { Conclusion, WhereFrom } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { Rows } from "@/platform/shell/rows";
import { isFaster, rivalWords } from "@/platform/shell/rival-words";
import { ShowMore } from "@/platform/shell/show-more";
import type { Cell, Domains, Reviews, TableRow as Row } from "../types";
import type { Shown, View } from "../view";
import { Decide } from "./controls";
import { link, type Words, wordsOf } from "./words";

/** The columns of the table and the figure each of them is. */
const COLUMNS = { recommended: "rival_recommended", above: "rival_above", reviews: "listing_reviews", domains: "rival_domains" } as const;
type Column = keyof typeof COLUMNS;
const KEYS = Object.keys(COLUMNS) as Column[];
export const COMPETITOR_FIGURES = Object.values(COLUMNS);
export type CompetitorFigure = (typeof COMPETITOR_FIGURES)[number];
export const LINES = 8;
const TO_KNOW = 40;

type Said = { now: string | null; why: string; since: string | null; at: Date | null; from: Date | null };
/** Days within which a reading still belongs to point zero. */
const NEAR = 3 * 86_400_000;
/** One cell in words. */
function saidIn(row: Row, column: Column, { t, format }: Words): Said | null {
  const cell: Cell<Fraction> | Cell<Reviews> | Cell<Domains> | null = row[column];
  if (!cell) return null;
  const fraction = ({ hits, of }: Fraction) => t("analysis.fraction", { hits, of });
  const text = (value: Fraction | Reviews | Domains) =>
    "hits" in value ? fraction(value) : "rating" in value ? (value.rating === null ? format.number(value.count) : t("competitors.votes", { count: value.count, rating: format.number(value.rating, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })) : value.isWhole ? format.number(value.count) : t("competitors.atLeast", { count: value.count });
  const { now, since, why } = cell;
  return { now: now && text(now.value), why: t(`competitors.why.${why ?? "not_read"}`), since: since && t("competitors.fromTo", { then: text(since.then), now: text(since.now) }), at: now?.at ?? null, from: since?.at ?? null };
}

/** One row for each firm, one block on a phone. It is no league: the order is that of the list. */
function FirmsTable({ view, here, words }: { view: View; here: string; words: Words }) {
  const { t, day } = words;
  // Ours may be read more often than theirs, so the oldest is said too.
  const dates = KEYS.flatMap((column) => {
    const days = [...new Set(view.rows.flatMap((row) => saidIn(row, column, words)?.at ?? []).sort((a, b) => a.getTime() - b.getTime()).map(day))];
    return days.length ? [{ column, when: days.length > 1 ? t("competitors.range", { from: days[0], to: days.at(-1)! }) : days[0] }] : [];
  });
  const isOneDay = dates.length === KEYS.length && dates.every(({ when }) => when === dates[0].when);
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2" data-testid="competitors-table">
      <h2 id="competitors-table" tabIndex={-1} className="sr-only">{t("competitors.table")}</h2>
      <Table aria-label={t("competitors.table")} role="table" className="grid @3xl/main:table">
        <TableHeader role="rowgroup" className="sr-only @3xl/main:not-sr-only @3xl/main:table-header-group">
          <TableRow role="row">
            <TableHead role="columnheader" scope="col">{t("competitors.firm")}</TableHead>
            {KEYS.map((column) => <TableHead key={column} role="columnheader" scope="col" className="h-auto py-2 whitespace-normal"><Link id={`read-figure-${COLUMNS[column]}`} href={`${here}?figure=${COLUMNS[column]}`} scroll={false} className={link}>{t(`competitors.columns.${column}`)}</Link></TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className="grid @3xl/main:table-row-group">
          {view.rows.map((row) => (
            <TableRow key={row.id ?? "us"} role="row" className="grid grid-cols-2 gap-x-4 gap-y-3 px-3 py-4 @3xl/main:table-row" data-testid={row.id ? "competitor" : "our-firm"}>
              <TableHead role="rowheader" scope="row" className="col-span-2 h-auto min-w-40 px-0 py-0 align-top text-sm font-medium whitespace-normal text-foreground [overflow-wrap:anywhere] @3xl/main:px-3 @3xl/main:py-3">
                {row.id ? <Link id={`read-firm-${row.id}`} href={`${here}?firm=${row.id}`} scroll={false} className={link}>{row.name}</Link> : row.name}
                <span className="block text-xs font-normal text-muted-foreground">{row.id ? row.host !== row.name && row.host : t("competitors.you")}</span>
              </TableHead>
              {KEYS.map((column) => {
                const said = saidIn(row, column, words);
                return (
                  <TableCell key={column} role="cell" className={`h-auto px-0 py-0 align-top whitespace-normal @3xl/main:table-cell @3xl/main:px-3 @3xl/main:py-3 ${said ? "" : "hidden"}`}>
                    <span className="block text-xs text-muted-foreground @3xl/main:hidden">{t(`competitors.columns.${column}`)}</span>
                    {!said ? <span className="text-muted-foreground">—</span> : said.now === null ? <><span className="block text-sm">{t("audit.noData")}</span><span className="block text-xs text-muted-foreground">{said.why}</span></> : (
                      <><span className="block text-base tabular-nums">{said.now}</span><span className="block text-xs text-muted-foreground tabular-nums">{said.since ?? t("competitors.noComparison")}{said.from && view.zeroAt && said.from.getTime() - view.zeroAt.getTime() > NEAR && <span className="block">{t("competitors.from", { when: day(said.from) })}</span>}</span></>
                    )}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {dates.length > 0 && <p className="text-xs text-muted-foreground" data-testid="competitors-fresh">{isOneDay ? t("competitors.freshAll", { when: dates[0].when }) : dates.map(({ column, when }) => t("competitors.fresh", { what: t(`competitors.columns.${column}`), when })).join(" · ")}</p>}
    </section>
  );
}

/** What a change says before and after, as text and never as a link. */
function sides(one: Shown, { t, format }: Words) {
  const { before, after, kind, of } = one;
  const text = (value: string | number) => (typeof value === "number" ? format.number(value) : kind === "price" ? value.replace(/\b(pln|eur|usd|gbp|czk)\b/g, (code) => code.toUpperCase()) : value);
  if (kind === "places") return null;
  if (isFaster(one)) return t("competitors.grown", { theirs: Number(after), ours: Number(before), count: one.firms.length });
  if (of !== undefined) return t("competitors.fromTo", { then: t("analysis.fraction", { hits: Number(before), of }), now: t("analysis.fraction", { hits: Number(after), of }) });
  if (before === null && after === null) return null;
  if (before === null) return text(after!);
  return t("competitors.fromTo", { then: text(before), now: after === null ? t("competitors.nothing") : text(after) });
}

function Line({ one, id, siteId, words }: { one: Shown; id: string; siteId: string; words: Words }) {
  const { t, day, outward } = words;
  const [said, { who, what }] = [sides(one, words), rivalWords(one, words)];
  return (
    <li className="grid gap-1 border-t border-border py-3 text-sm @2xl/main:grid-cols-[minmax(0,1fr)_auto] @2xl/main:gap-x-6">
      <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
        <span id={id} tabIndex={-1}><span className="font-medium">{who}</span>: {what}</span>
        {said && <span className="line-clamp-3 text-text-secondary">{said}</span>}
        <span className="text-xs text-muted-foreground">{one.at ? day(one.at) : one.from ? t("competitors.between", { from: day(one.from), to: day(one.to) }) : t("competitors.seenOn", { when: day(one.to) })}{one.url && <> · {outward(one.url, t("competitors.evidence"))}</>}</span>
      </span>
      {one.consequence !== "inform" && <span>{one.linkPlaceId ? <Link href={`/sites/${siteId}/google/links?place=${one.linkPlaceId}`} className={link}>{t("competitors.went.place")}</Link> : one.taskId ? <Link href={`/sites/${siteId}/tasks/${one.taskId}`} className={link}>{t(`competitors.went.${one.consequence}`)}</Link> : <span className="text-text-secondary">{t("competitors.went.none")}</span>}</span>}
    </li>
  );
}

function Notice({ view, siteId, words: { t, day }, swap, refuse }: { view: View; siteId: string; words: Words } & Actions) {
  const { proposal } = view;
  if (!proposal) return null;
  const { kind, from, name, theirs, listed, before } = proposal;
  return (
    <Panel title={t(`competitors.swap.title.${kind === "swap" ? "swap" : "add"}`, { name })} data-testid="competitors-swap">
      <div className="grid gap-4">
        <p className="max-w-[56ch] text-sm">{t(`competitors.swap.${from}`, { name, ...theirs })} {before && t(listed ? "competitors.swap.before" : "competitors.swap.beforeEmpty", { when: day(before) })} {listed && t("competitors.swap.listed", listed)}</p>
        <div className="flex flex-wrap items-center gap-2">
          {kind === "address" && <Link href={`/sites/${siteId}/settings?${new URLSearchParams({ firm: name })}#firms`} className={buttonVariants({ size: "sm" })}>{t("competitors.swap.address")}</Link>}
          <Decide siteId={siteId} proposalKey={proposal.key} isSwap={kind === "swap"} accept={kind === "address" ? undefined : swap} refuse={refuse} />
        </div>
      </div>
    </Panel>
  );
}

function Behind({ figure, view, here, words }: { figure: CompetitorFigure; view: View; here: string; words: Words }) {
  const { t, day } = words;
  const column = KEYS.find((key) => COLUMNS[key] === figure)!;
  const rows = view.rows.flatMap((row) => { const said = saidIn(row, column, words); return said ? [{ row, said }] : []; });
  const [at] = rows.flatMap(({ said }) => said.at ?? []).sort((a, b) => b.getTime() - a.getTime());
  return (
    <FigureSheet metric={figure} back={here} of={t(`competitors.of.${column}`)} measured={at ? day(at) : null} reference={t("competitors.reference")}>
      <Rows label={t("figure.rows")} isTitled={false} empty={t("audit.noData")} head={[t("competitors.firm"), t("overview.table.now"), t("competitors.sinceZero")]}
        rows={rows.map(({ row, said }) => ({ key: row.id ?? "us", cells: [row.name, <span key="now" className="whitespace-normal">{said.now ?? said.why}{said.at && <span className="block whitespace-nowrap text-xs text-muted-foreground">{day(said.at)}</span>}</span>, <span key="since" className="whitespace-normal">{said.since ?? t("competitors.noComparison")}{said.from && <span className="block whitespace-nowrap text-xs text-muted-foreground">{t("competitors.from", { when: day(said.from) })}</span>}</span>] }))} />
      {column === "above" && <Rows label={t("competitors.byPhrase")} empty={t("audit.noData")} head={[t("competitors.phrase"), t("competitors.whoAbove")]}
        rows={view.phrases.map(({ phrase, above }) => ({ key: phrase, cells: [phrase, <span key="above" className="whitespace-normal">{above.length ? above.map((id) => view.rows.find((row) => row.id === id)?.name).join(", ") : t("competitors.nobody")}</span>] }))} />}
    </FigureSheet>
  );
}

type Actions = Pick<Parameters<typeof Decide>[0], "refuse"> & { swap: (siteId: string, key: string) => Promise<Result> };

/** What the confirmed competitors have and what they changed, with the one thing that follows. `yes`: the button of an admin that lets the comparison repeat itself. */
export async function Competitors({ siteId, view, figure, rows = LINES, yes, children, ...actions }: { siteId: string; view: View; figure?: CompetitorFigure; /** Lines of changes. */ rows?: number; yes: ReactNode; /** The sheet of a firm. */ children?: ReactNode } & Actions) {
  const words = await wordsOf(view.zone);
  const { t, day } = words;
  const here = `/sites/${siteId}/competitors`;
  const settings = <Link href={`/sites/${siteId}/settings#firms`} className={link}>{t("competitors.change")}</Link>;
  const { firms, toDo, toKnow, comparedAt, nextOn } = view;
  if (!firms.length)
    return (
      <div className="grid w-full max-w-work min-w-0 gap-10" data-testid="competitors">
        <EmptyState title={t("competitors.empty")} description={t("competitors.emptyHelp")} action={<Link href={`/sites/${siteId}/settings#firms`} className={buttonVariants()}>{t("competitors.addFirst")}</Link>} />
        <Notice view={view} siteId={siteId} words={words} {...actions} />
      </div>
    );
  const shown = toDo.slice(0, rows);
  const task = toDo.find(({ taskId }) => taskId);
  // Noon, so that the day is the same in every zone.
  const next = nextOn && day(`${nextOn}T12:00:00Z`);
  return (
    <div className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10" data-testid="competitors">
      <div className="grid gap-3">
        <Conclusion>{!comparedAt ? t("competitors.notCompared") : toDo.length ? t("competitors.toDo", { count: toDo.length }) : toKnow.length ? t("competitors.nothingToDo", { count: toKnow.length }) : t(view.isFirst ? "competitors.firstReading" : "competitors.noChange")}</Conclusion>
        <p className="max-w-[56ch] text-sm text-text-secondary" data-testid="competitors-status">
          {comparedAt && t("competitors.comparedOn", { when: day(comparedAt) })} {view.missed.length > 0 && t("competitors.missed", { firms: words.format.list(view.missed) })} {next ? t("competitors.nextOn", { when: next }) : t(view.isRepeating ? "competitors.waitsForYes" : "competitors.off")} {task ? <Link href={`/sites/${siteId}/tasks/${task.taskId}`} className={link}>{t("competitors.toTask")}</Link> : next && t("competitors.nothingNeeded")} {!next && !view.isRepeating && <Link href={`/sites/${siteId}/cost`} className={link}>{t("competitors.toRhythm")}</Link>}
        </p>
        {yes}
      </div>
      <Notice view={view} siteId={siteId} words={words} {...actions} />
      <FirmsTable view={view} here={here} words={words} />
      {comparedAt && (
        <Panel variant="plain" title={t("competitors.changes")} data-testid="competitors-changes">
          {shown.length ? (
            <div className="grid gap-4">
              <ul>{shown.map((one, i) => <Line key={i} id={`change-${i}`} one={one} siteId={siteId} words={words} />)}</ul>
              <ShowMore href={`${here}?rows=${rows + LINES}`} next={toDo.length > rows ? `change-${rows}` : undefined}>{t("competitors.more", { count: toDo.length - rows })}</ShowMore>
            </div>
          ) : <p className="text-sm text-text-secondary">{t("competitors.nothingFollows")}</p>}
        </Panel>
      )}
      <div className="grid gap-3">
        {toKnow.length > 0 && (
          <Closed title={t("competitors.toKnow")} count={toKnow.length}>
            <p className="max-w-[56ch] text-sm text-text-secondary">{t("competitors.toKnowHelp")}</p>
            <ul>{toKnow.slice(0, TO_KNOW).map((one, i) => <Line key={i} id={`know-${i}`} one={one} siteId={siteId} words={words} />)}</ul>
            {toKnow.length > TO_KNOW && <p className="text-sm text-text-secondary">{t("figure.shown", { shown: TO_KNOW, total: toKnow.length })}</p>}
          </Closed>
        )}
        <WhereFrom>
          <p>{t("competitors.how")}</p>
          <p>{t("competitors.howAbove")}</p>
          <p>{t("competitors.howDomains")}</p>
          <p>{t("metrics.rival_new_domains.what")}</p>
          <p>{t("competitors.notRead")}</p>
          <p>{settings}</p>
        </WhereFrom>
      </div>
      {children ?? (figure && <Behind figure={figure} view={view} here={here} words={words} />)}
    </div>
  );
}
