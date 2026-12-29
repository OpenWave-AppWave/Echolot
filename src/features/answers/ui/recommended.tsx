import { cn } from "cn";
import Link from "next/link";
import { z } from "zod";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { code } from "@/platform/db/question-kinds";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { Conclusion, ShareBar, ShareRow, toneOf } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { FigureSheet } from "@/platform/shell/figure-sheet";
import { type FigureName, FIGURES, partsOf } from "../analysis/figures";
import { type Column, gapsOf, markOf, matrixOf, neverIn, type Row, TABLE_ROWS } from "../analysis/matrix";
import { type Analysis as Data, cellOf, type Value, type zeroVersions } from "../analysis/page";
import { ASKING } from "../platforms";
import type { Format, Shown, T } from "./analysis";
import { isTooFew } from "./answer-funnel";
import { Pages } from "./claims";
import { aboutValue, FigureTable, HeldAgainst } from "./figure-table";
import { Reading } from "./reading";
import { Square, Squares } from "./squares";

const CELL = z.object({ question: z.uuid(), platform: z.enum(PLATFORMS) });
/** What stands closed below the table. A sheet that was opened from one goes back to it open, where its link is. */
const PARTS = ["others", "memory", "figures"] as const;
type Part = (typeof PARTS)[number];
const AT = z.object({ page: z.coerce.number().int().min(1).catch(1), open: z.enum(PARTS).optional().catch(undefined) });

/** Whether the answers are enough to speak of the firm: the sentence and every colour of the page ask this, so that they cannot disagree. */
const isJudged = (data: Data) => data.figures.find(({ name }) => name === "answers_recommended")!.searched.state === "known" && !isTooFew(data, "answers_recommended");

/** How often the firm is recommended, in a sentence. */
function conclusionOf(data: Data, phase: Shown["phase"], t: T): string {
  if (phase) return t(`score.conclusion.${phase}`);
  const value = data.figures.find(({ name }) => name === "answers_recommended")!.searched;
  if (value.state !== "known" || !isJudged(data)) return t(`score.conclusion.${value.state === "known" || value.state === "few" ? "few" : "unread"}`);
  const { read, failed, valid } = data.report.chosen!;
  return t(`score.conclusion.${read - failed < valid ? "partly" : value.fraction.hits ? "recommended" : "never"}`, value.fraction);
}

/** Whom the assistants recommend: the answer in a sentence, how each assistant does, every buying question, and the rest closed under its name. */
export function Recommended({ data, id, search, here, phase, under, next, against, measuredAt, timeZone, language, t, format }: Shown) {
  const { measured, report: { answers }, vacant } = data;
  const asked = CELL.safeParse(search).data;
  const cell = asked && cellOf(answers, measured, asked.question, asked.platform);
  const counted = z.enum(FIGURES).safeParse(search.figure).data;
  const buying = matrixOf(data, ["buying"]);
  const others = matrixOf(data, ["brand", "informational"]);
  const memory = matrixOf(data, ["brand"], true);
  const pages = Math.max(1, Math.ceil(buying.rows.length / TABLE_ROWS));
  const at = AT.parse(search);
  const page = Math.min(at.page, pages);
  const path = (query: Record<string, string>, of = page) => {
    const all = new URLSearchParams({ ...query, ...(of > 1 && { page: `${of}` }) }).toString();
    return `${here}${all && `?${all}`}`;
  };
  const partOf = (question: string): Part | undefined => (asked && ASKING[asked.platform].memory ? "memory" : others.rows.some((row) => row.id === question) ? "others" : undefined);
  const part = counted ? "figures" : asked ? partOf(asked.question) : at.open;
  const back = path(part ? { open: part } : {});
  const matrix = { path, language, t };
  const judged = !phase && isJudged(data);
  // The best first; an assistant without an answer that counts goes last.
  const assistants = buying.columns.map((column, i) => ({ ...column, questions: buying.rows.filter(({ cells }) => cells[i]?.of).length })).filter(({ isAsked }) => isAsked).sort((a, b) => (b.of ? b.hits / b.of : -1) - (a.of ? a.hits / a.of : -1));
  return (
    <>
      <div className="grid gap-3">
        <Conclusion>{conclusionOf(data, phase, t)}</Conclusion>
        {under}
      </div>
      {/* While it still asks or reads, no share of an assistant is final. */}
      {!phase && assistants.length > 0 && buying.rows.length > 0 && (
        <Panel variant="plain" title={t("analysis.byAssistant")} data-testid="assistants">
          <ul className="grid gap-x-8 gap-y-4 @3xl/main:grid-cols-2">
            {/* An assistant is one by itself, so here only its questions can be too few. */}
            {assistants.map(({ platform, hits, of, questions }) => <ShareRow key={platform} label={<span className="font-medium">{t(`answers.platform.${platform}`)}</span>} value={hits} of={of} tone={judged ? toneOf(hits, of, questions > 1) : "neutral"} />)}
          </ul>
        </Panel>
      )}
      {buying.rows.length > 0 && (
        <Panel variant="plain" title={<span id="questions-table" tabIndex={-1}>{t("analysis.whom.table")}</span>} description={<Legend hit={t("analysis.whom.hit")} miss={t("analysis.whom.miss")} t={t} />}>
          <Matrix {...matrix} label={t("analysis.whom.table")} columns={buying.columns} rows={buying.rows.slice((page - 1) * TABLE_ROWS, page * TABLE_ROWS)} totals={{ isJudged: judged }} />
          <Pages page={page} pages={pages} to={(number) => path({}, number)} t={t} />
          <p className="pt-3 text-sm"><Link href={`/sites/${id}/competitors`} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("competitors.see")}</Link></p>
        </Panel>
      )}
      {next}
      <div className="grid min-w-0 grid-cols-1 gap-4">
        {others.rows.length > 0 && (
          <Closed title={t("analysis.whom.others")} count={others.rows.length} open={part === "others"}>
            <div className="grid min-w-0 grid-cols-1 gap-3">
              <p className="text-xs text-muted-foreground"><Legend hit={`${t("analysis.whom.describes")} / ${t("analysis.whom.hit")}`} miss={`${t("analysis.whom.describesNot")} / ${t("analysis.whom.miss")}`} t={t} /></p>
              <Matrix {...matrix} label={t("analysis.whom.others")} {...others} />
            </div>
          </Closed>
        )}
        {memory.rows.length > 0 && (
          <Closed title={t("analysis.tableMemory")} count={memory.rows.length} open={part === "memory"}>
            <div className="grid min-w-0 grid-cols-1 gap-3">
              <p className="max-w-[56ch] text-sm text-text-secondary">{t("analysis.tableMemoryHelp")}</p>
              <p className="text-xs text-muted-foreground"><Legend hit={t("analysis.whom.describes")} miss={t("analysis.whom.describesNot")} t={t} /></p>
              <Matrix {...matrix} label={t("analysis.tableMemory")} {...memory} />
            </div>
          </Closed>
        )}
        {vacant.length > 0 && <Closed title={t("analysis.vacant")} count={vacant.length}><Vacant free={vacant} answers={answers} language={language} t={t} /></Closed>}
        <Closed title={t("analysis.whom.all")} count={data.figures.length} open={part === "figures"}>
          <FigureTable data={data} against={against} hrefOf={(name) => path({ figure: name })} />
        </Closed>
      </div>
      {counted && <Counted name={counted} data={data} siteId={id} back={back} measured={measuredAt} language={language} t={t} format={format} />}
      {asked && cell && cell.here.length > 0 && <Opened key={`${asked.question}-${asked.platform}`} cell={cell} measured={measured} siteId={id} back={back} timeZone={timeZone} language={language} t={t} />}
    </>
  );
}

/** What explains the numbers of this view. */
export function RecommendedNotes({ data, phase, against, t }: Shown) {
  const never = neverIn(matrixOf(data, ["buying"]).rows);
  return (
    <>
      {/* "Not once" is said only where the answers are enough to say it. */}
      <p>{t("analysis.tableHelp")} {!phase && isJudged(data) && never.count > 0 && t("analysis.whom.atNone", never)}</p>
      <p>{t("analysis.barColour")}</p>
      <p>{t("analysis.figuresHelp")}</p>
      <HeldAgainst against={against} />
    </>
  );
}

/** The answers of one field: whom each recommends first, its words and what was read in them when it is opened. */
function Opened({ cell, measured, siteId, back, timeZone, language, t }: { cell: ReturnType<typeof cellOf>; measured: Data["measured"]; siteId: string; back: string; timeZone: string; language: string; t: T }) {
  const answers = cell.here.toSorted((a, b) => a.repetition - b.repetition);
  const [{ questionId, platform, position, question, basket }] = answers;
  const { fraction, notes } = cellText(cell, t);
  const said = { hit: t(basket === "brand" ? "analysis.whom.describes" : "analysis.whom.hit"), miss: t(basket === "brand" ? "analysis.whom.describesNot" : "analysis.whom.miss"), gap: t("analysis.whom.gap") };
  return (
    <AddressSheet id={`${questionId}-${platform}`} list="questions-table" name={`${code(position)} ${question}`} title={<>{code(position)} <span lang={language}>{question}</span></>} about={t(`answers.platform.${platform}`)} back={back}>
      <div className="grid gap-1 text-sm">
        <p className="flex items-center gap-3"><Squares hits={cell.hits} of={cell.of} gaps={gapsOf(cell)} /><span>{said.hit}: {fraction ?? t("analysis.cell.noResult")}</span></p>
        {notes.length > 0 && <p className="text-xs text-muted-foreground">{notes.join(", ")}</p>}
      </div>
      <section className="grid">
        <h3 className="text-sm font-medium">{t("analysis.whom.list")}</h3>
        {answers.map((one) => {
          const { list, standing } = one.outcome;
          const mark = markOf(one, measured);
          return (
            <details key={one.id} open={answers.length === 1} className="border-b border-border py-3 text-sm">
              <summary className="cursor-pointer [overflow-wrap:anywhere]">
                <Square mark={mark} /> <span className="text-muted-foreground">{t("analysis.answerNumber", { number: one.repetition })}, {said[mark]}:</span>{" "}
                {list.length ? <span lang={language}>{list.join(", ")}</span> : standing === "unread" || standing === "refused" ? t("audit.noData") : t("analysis.says.nobody")}
              </summary>
              <div className="surface-panel my-3 px-4 py-3 leading-[1.375rem] whitespace-pre-wrap [overflow-wrap:anywhere]" lang={language}>{one.text}</div>
              <Reading siteId={siteId} answer={one} timeZone={timeZone} language={language} about={[t(`answers.platform.${platform}`), t("analysis.answerNumber", { number: one.repetition })].join(", ")} />
              <Link href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="mt-3 inline-flex min-h-6 items-center underline underline-offset-4">{t("analysis.wholeAnswer")}</Link>
            </details>
          );
        })}
      </section>
    </AddressSheet>
  );
}

export function Amount({ label, value, t, format }: { label: string; value: Value; t: T; format: Format }) {
  return (
    <div className="grid content-start gap-0.5 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      {value.state === "known" && <span className="figure text-base">{t("analysis.fraction", { hits: value.fraction.hits, of: value.fraction.of })}</span>}
      {aboutValue(value, t, format).map((line) => <span key={line} className="text-text-secondary">{line}</span>)}
    </div>
  );
}

/** Two readings of the same answers of point zero, side by side. What differs may be the model, so nothing is counted from it. */
export function ZeroVersions({ zero: { at, versions }, timeZone, t, format }: { zero: NonNullable<Awaited<ReturnType<typeof zeroVersions>>>; timeZone: string; t: T; format: Format }) {
  const rows = FIGURES.map((name) => ({ name, of: versions.map(({ figures }) => figures.find((one) => one.name === name)) })).filter(({ of }) => of.some(Boolean));
  return (
    <Panel variant="plain" headingLevel={3} title={t("analysis.zero.versions")} description={t("analysis.zero.versionsHelp")}>
      <Table aria-label={t("analysis.zero.versions")} data-testid="zero-versions">
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-24">{t("analysis.zero.figure")}</TableHead>
            {versions.map(({ chosen: { version, read, failed, valid } }, i) => <TableHead key={i} className="h-auto min-w-32 py-2 whitespace-normal [overflow-wrap:anywhere]">{t("analysis.zero.column", { model: version.canonical ?? version.model, version: version.promptVersion, date: format.dateTime(at, { dateStyle: "long", timeZone }), done: read - failed, total: valid })}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ name, of }) => (
            <TableRow key={name}>
              <TableHead scope="row" className="h-auto py-2 align-top text-sm whitespace-normal text-foreground">{t(`metrics.${name}.name`)}</TableHead>
              {of.map((one, i) => (
                <TableCell key={i} className="h-auto py-2 align-top whitespace-normal">
                  <div className="grid gap-2">{!one ? <span className="text-text-secondary">{t("tools.noData")}</span> : (["searched", "memory"] as const).filter((side) => one[side].state !== "apart").map((side) => <Amount key={side} label={t(`analysis.${side}`)} value={one[side]} t={t} format={format} />)}</div>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

/** A figure with the answers it is counted from. Each opens as it was stored. */
export function Counted({ name, data: { figures, report: { answers } }, siteId, back, measured, language, t, format }: { name: FigureName; data: Data; siteId: string; back: string; measured: string; language: string; t: T; format: Format }) {
  const shown = figures.find((one) => one.name === name);
  if (!shown) return null;
  const { searched, memory } = shown;
  const sides = ([["searched", searched], ["memory", memory]] as const).filter(([, { state }]) => state !== "apart").map(([side, value]) => ({ side, value, parts: value.state === "none" ? [] : partsOf(name, answers, side).filter(({ of }) => of) }));
  const counted = sides.filter(({ parts }) => parts.length);
  const total = (parts: { of: number }[]) => format.number(parts.reduce((sum, { of }) => sum + of, 0));
  return (
    <FigureSheet
      metric={name}
      value={<span className="grid gap-3">{sides.map(({ side, value }) => <Amount key={side} label={t(`analysis.${side}`)} value={value} t={t} format={format} />)}</span>}
      of={!counted.length ? t("audit.noData") : <span className="grid">{counted.map(({ side, parts }) => <span key={side}>{t(`analysis.${side}`)}: {t(`analysis.countedIn.${name === "facts_correct" ? "facts" : name === "titles_fresh" ? "titles" : name === "models_remember" ? "models" : name === "share_of_voice" ? "recommendations" : "answers"}`, { count: total(parts) })}</span>)}</span>}
      measured={measured}
      back={back}
    >
      {!counted.length && <p className="text-sm text-text-secondary">{t("analysis.value.none")}</p>}
      {counted.map(({ side, parts }) => (
        <ul key={side} aria-label={t(`analysis.${side}`)} className="grid">
          {parts.toSorted((a, b) => b.hits / b.of - a.hits / a.of || a.one.position - b.one.position).map(({ one, hits, of }) => (
            <li key={one.id} className="flex items-start justify-between gap-4 border-b border-border py-2 text-sm">
              <Link href={`/sites/${siteId}/ai/answers?answer=${one.id}`} className="grid min-w-0 underline-offset-4 hover:underline [overflow-wrap:anywhere]">
                <span className="underline underline-offset-4">{code(one.position)} <span lang={language}>{one.question}</span></span>
                <span className="text-xs text-muted-foreground">{t(`answers.platform.${one.platform}`)}, {t("analysis.answerNumber", { number: one.repetition })}</span>
              </Link>
              {of === 1 ? <Badge variant={hits ? "success" : "neutral"}>{t(hits ? "audit.yes" : "audit.no")}</Badge> : <span className="shrink-0 tabular-nums">{t("analysis.fraction", { hits, of })}</span>}
            </li>
          ))}
        </ul>
      ))}
    </FigureSheet>
  );
}

/** What each kind of square says. */
function Legend({ hit, miss, t }: { hit: string; miss: string; t: T }) {
  return (
    <span className="flex flex-wrap gap-x-4">
      {([["hit", hit], ["miss", miss], ["gap", t("analysis.whom.gap")]] as const).map(([mark, says]) => <span key={mark} className="inline-flex items-center gap-1.5"><Square mark={mark} />{says}</span>)}
    </span>
  );
}

/** The question stays in sight while the assistants beside it are scrolled; narrow, its total stands under it. */
const ASIDE = "sticky left-0 z-1 min-w-36 bg-card @3xl:static @3xl:min-w-44";
type Path = (query: Record<string, string>) => string;
/** Each question on each platform, a square for every answer. A field opens what was read in its answers. `totals`: the table says how each question does in all, and in colour once the answers are enough to judge. */
function Matrix({ label, columns, rows, totals, path, language, t }: { label: string; columns: Column[]; rows: Row[]; totals?: { isJudged: boolean }; path: Path; language: string; t: T }) {
  const total = ({ hits, of }: { hits: number; of: number }) => (of ? t("analysis.fraction", { hits, of }) : "—");
  // An assistant that nobody asked is named under the table, not drawn as a column of dashes.
  const asked = columns.map((column, i) => ({ ...column, i })).filter(({ isAsked }) => isAsked);
  const silent = columns.filter(({ isAsked }) => !isAsked).map(({ platform }) => t(`answers.platform.${platform}`));
  const all = columns.reduce((sum, { hits, of }) => ({ hits: sum.hits + hits, of: sum.of + of }), { hits: 0, of: 0 });
  // A question is one by itself, so here only its assistants can be too few.
  const share = (row: Row) => <span className="grid gap-1.5">{total(row)}<ShareBar value={row.hits} of={row.of} tone={totals?.isJudged ? toneOf(row.hits, row.of, row.cells.filter((cell) => cell?.of).length > 1) : "neutral"} /></span>;
  return (
    <>
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            {/* Its own surface covers the rule under the header. */}
            <TableHead scope="col" className={cn(ASIDE, "shadow-[inset_0_-1px_0_var(--foreground)]")}>{t("analysis.question")}</TableHead>
            {totals && <TableHead scope="col" className="min-w-28 @max-3xl:hidden">{t("analysis.whom.total")}</TableHead>}
            {asked.map(({ platform }) => <TableHead key={platform} scope="col" className="h-auto min-w-20 py-2 whitespace-normal">{t(`answers.platform.${platform}`)}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {totals && (
            <TableRow className="bg-muted" data-testid="totals">
              <TableHead scope="row" className={cn(ASIDE, "bg-muted text-sm text-foreground")}>{t("analysis.whom.total")} <span className="@3xl:hidden">{total(all)}</span></TableHead>
              <TableCell className="font-medium @max-3xl:hidden">{total(all)}</TableCell>
              {asked.map((column) => <TableCell key={column.platform} className="font-medium">{total(column)}</TableCell>)}
            </TableRow>
          )}
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableHead scope="row" className={cn(ASIDE, "h-auto py-2 text-sm font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]")}>
                <span className="text-muted-foreground">{code(row.position)}</span> <span lang={language}>{row.text}</span>
                {!totals && <span className="block text-xs text-muted-foreground">{t(`questions.baskets.${row.basket}`)}</span>}
                {totals && row.rival && <span className="block text-xs text-muted-foreground">{t("analysis.whom.instead", { ...row.rival, of: row.of })}</span>}
                {totals && <span className="mt-1 block @3xl:hidden">{share(row)}</span>}
              </TableHead>
              {totals && <TableCell className="h-auto py-2 @max-3xl:hidden">{share(row)}</TableCell>}
              {asked.map(({ platform, i }) => <Cell key={platform} cell={row.cells[i]} href={path({ question: row.id, platform })} id={`${row.id}-${platform}`} name={`${code(row.position)}, ${t(`answers.platform.${platform}`)}`} t={t} />)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {silent.length > 0 && <p className="pt-3 text-xs text-muted-foreground">{t("report.gap.not_reached", { platform: silent.join("; ") })}</p>}
    </>
  );
}

/** The fraction of one field, or null, and what is left out of it. */
export const cellText = (cell: ReturnType<typeof cellOf>, t: T) => ({
  fraction: cell.of > 0 ? t("analysis.fraction", { hits: cell.hits, of: cell.of }) : null,
  notes: (["none", "missing", "unread", "refused", "uncertain", "memory"] as const).flatMap((key) => (cell[key] ? [t(`analysis.cell.${key}`, { count: cell[key] })] : [])),
});

function Cell({ cell, href, id, name, t }: { cell: Row["cells"][number]; href: string; id: string; name: string; t: T }) {
  const { fraction, notes } = cell ? cellText(cell, t) : { fraction: null, notes: [] };
  const says = fraction ?? t(!cell ? "analysis.cell.notAsked" : cell.here.length ? "analysis.cell.noResult" : cell.missing ? "analysis.cell.noData" : "analysis.cell.noAnswer");
  // Next to narrow columns the fraction stands in digits too.
  const drawn = cell && <><Squares hits={cell.hits} of={cell.of} gaps={gapsOf(cell)} />{fraction && <span aria-hidden="true" className="text-xs @3xl:hidden">{fraction}</span>}</>;
  return (
    <TableCell className="h-auto py-2">
      {cell && cell.here.length > 0 ? (
        <Link id={`read-${id}`} href={href} scroll={false} aria-label={`${name}: ${[says, ...notes].join(", ")}`} className="inline-grid scroll-ml-40 min-h-6 min-w-6 content-center gap-0.5 hover:outline hover:outline-offset-2">{drawn}</Link>
      ) : (
        <>{cell?.missing ? drawn : <span aria-hidden="true" className="text-text-secondary">—</span>}<span className="sr-only">{[says, ...notes].join(", ")}</span></>
      )}
    </TableCell>
  );
}

/** Buying questions where some answer recommends nobody, the emptiest first. */
function Vacant({ free, answers, language, t }: { free: Data["vacant"]; answers: Data["report"]["answers"]; language: string; t: T }) {
  return (
    <div className="grid gap-3">
      <p className="max-w-[56ch] text-sm text-text-secondary">{t("analysis.vacantHelp")}</p>
      <ul className="grid gap-x-8 gap-y-4 @3xl/main:grid-cols-2">
        {free.map(({ questionId, position, hits, of }) => <ShareRow key={questionId} label={<span className="[overflow-wrap:anywhere]"><span className="text-muted-foreground">{code(position)}</span> <span lang={language}>{answers.find((one) => one.questionId === questionId)!.question}</span></span>} value={hits} of={of} />)}
      </ul>
    </div>
  );
}
