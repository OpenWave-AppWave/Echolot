import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Ledger } from "@/components/ledger";
import { LinkChip } from "@/components/link-chip";
import { Panel } from "@/components/panel";
import { RankBars } from "@/components/rank-bars";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Platform } from "@/platform/db/answer-kinds";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { withoutQueryValues } from "@/platform/db/client";
import { BASKETS, code } from "@/platform/db/question-kinds";
import { reasonText } from "@/platform/providers/reasons";
import { RunProgress } from "@/platform/shell/run-progress";
import { type FigureName, FIGURES, partsOf, RANK_NEEDS } from "../analysis/figures";
import { type Analysis as Data, analysisOf, cellOf, type Claim, type Mention, type Value, zeroVersions } from "../analysis/page";
import { zeroStanding } from "../analysis/zero";
import { ASKING } from "../platforms";
import { siteNow } from "../reports";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { type Corrected, Decide, DomainType, ReadAnswers } from "./corrections";
import { ReadingEstimate } from "./estimate";
import { DecidedBy, Reading, Said, VerdictBadge, Why } from "./reading";
import { ReadZero } from "./read-zero";

export type T = Awaited<ReturnType<typeof getTranslations<never>>>;
export type Format = Awaited<ReturnType<typeof getFormatter>>;
const CELL = z.object({ question: z.uuid(), platform: z.enum(PLATFORMS) });
export const DOMAINS = 20;
/** Bars compare named things only from three on, and at most twelve can be told apart. */
const BARS = { least: 3, most: 12 };
const CLAIMS = 30;

/** What the assistants say about the firm: figures, questions by platform, facts to confirm and where the answers come from. */
export async function Analysis({ id, search, nextStep, corrected }: { id: string; search: Record<string, string | string[] | undefined>; nextStep: ReactNode; corrected: Corrected }) {
  if (!z.uuid().safeParse(id).success) notFound();
  const [t, format, locale, site, data] = await Promise.all([getTranslations(), getFormatter(), getLocale(), siteNow(id), withoutQueryValues(analysisOf(id))]);
  if (!site) notFound();
  if (!data)
    return (
      <div className="grid w-full max-w-work gap-10">
        {nextStep}
        <EmptyState title={t("analysis.emptyTitle")} description={t("analysis.emptyHelp")} />
      </div>
    );
  const { timeZone } = site;
  const language = site.language ?? "und";
  const { measured, report: { chosen, answers }, steps, works } = data;
  const here = `/sites/${id}/ai`;
  const asked = CELL.safeParse(search).data;
  const opened = asked && cellOf(answers, measured, asked.question, asked.platform).here;
  const counted = z.enum(FIGURES).safeParse(search.figure).data;
  const held = works && steps.some(({ status }) => status === "waiting");
  // Not while something runs: the page is drawn again with every result, and each of these goes through all the answers once more.
  const [zero, standing] = measured.run.kind === "point_zero" && !works ? await withoutQueryValues(Promise.all([zeroVersions(id, measured.run.id), zeroStanding(id)])) : [null, null];
  const noReading = !chosen || chosen.read === chosen.failed;
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {nextStep}
      <div className="grid justify-items-start gap-2">
        <h2 className="text-base font-medium first-letter:uppercase">{t("answers.run", { kind: t(`runs.kinds.${measured.run.kind}`), when: format.dateTime(measured.run.createdAt, { dateStyle: "long", timeZone }) })}</h2>
        <Read data={data} t={t} />
        {held ? <p className="max-w-2xl text-sm">{t("answers.held")}</p> : works && <div className="w-full"><RunProgress steps={steps} starting={t("answers.starting")} expect={t("answers.expect")} /></div>}
        {!works && answers.length > 0 && standing?.state !== "due" && <ReadAnswers siteId={id} again={!!chosen} estimate={<ReadingEstimate siteId={id} kind="analysis" />} />}
        {(standing?.state === "due" || standing?.state === "partial") && <ReadZero siteId={id} zero={measured.run} standing={standing} />}
      </div>
      {!noReading && (
        <>
          <Panel variant="plain" title={t("analysis.figures")} description={t("analysis.figuresHelp")}>
            <ul className="grid" data-testid="figures">
              {data.figures.map(({ name, searched, memory }) => (
                <li key={name} className="grid gap-x-6 gap-y-2 border-b border-border py-3 @2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)]">
                  <div className="grid content-start">
                    <h3 className="text-sm font-medium">{t(`metrics.${name}.name`)}</h3>
                    <p className="text-xs text-muted-foreground">{t(`metrics.${name}.what`)}</p>
                    <p className="text-xs text-muted-foreground"><FigureLink metric={name} href={`${here}?figure=${name}`} /></p>
                  </div>
                  <Amount label={t("analysis.searched")} value={searched} t={t} format={format} />
                  <Amount label={t("analysis.memory")} value={memory} t={t} format={format} />
                </li>
              ))}
            </ul>
          </Panel>
          {zero && <ZeroVersions zero={zero} timeZone={timeZone} t={t} format={format} />}
          {([false, true] as const).map((memory) => <Questions key={`${memory}`} data={data} memory={memory} here={here} language={language} t={t} />)}
          <Claims claims={data.claims} siteId={id} language={language} timeZone={timeZone} t={t} />
          <Vacant free={data.vacant} answers={answers} language={language} t={t} />
          <Sources data={data} siteId={id} corrected={corrected} here={here} isOpened={search.figure === "domain_answers"} measured={format.dateTime(measured.run.createdAt, { dateStyle: "long", timeZone })} language={language} t={t} />
        </>
      )}
      <Database mentions={data.mentions} country={new Intl.DisplayNames(locale, { type: "region" }).of(data.report.us.country) ?? data.report.us.country} t={t} format={format} timeZone={timeZone} />
      {!noReading && (
        <Panel variant="plain" title={t("analysis.names")} description={t("analysis.namesHelp")}>
          <Link href={`${here}/names`} className={buttonVariants({ variant: "secondary" })}>{t("analysis.toNames")}</Link>
        </Panel>
      )}
      {!noReading && counted && <Counted name={counted} data={data} siteId={id} back={here} measured={format.dateTime(measured.run.createdAt, { dateStyle: "long", timeZone })} language={language} t={t} format={format} />}
      {asked && opened && opened.length > 0 && (
        <AddressSheet key={`${asked.question}-${asked.platform}`} id={`${asked.question}-${asked.platform}`} list="questions-table" name={`${code(opened[0].position)} ${opened[0].question}`} title={<>{code(opened[0].position)} <span lang={language}>{opened[0].question}</span></>} about={t(`answers.platform.${asked.platform}`)} back={here}>
          {opened.map((one) => {
            const about = [t(`answers.platform.${one.platform}`), t("analysis.answerNumber", { number: one.repetition })].join(", ");
            return (
              <section key={one.id} className="grid gap-3 border-b border-border pb-5">
                {opened.length > 1 && <h2 className="text-base font-medium first-letter:uppercase">{t("analysis.answerNumber", { number: one.repetition })}</h2>}
                <Reading siteId={id} answer={one} timeZone={timeZone} language={language} about={about} />
                <Link href={`/sites/${id}/ai/answers?answer=${one.id}`} className="justify-self-start text-sm underline underline-offset-4">{t("analysis.wholeAnswer")}</Link>
              </section>
            );
          })}
        </AddressSheet>
      )}
    </div>
  );
}

/** Which model read how many of the answers, and what is not read: a figure counts only the read ones. */
function Read({ data: { report: { chosen, answers }, domains }, t }: { data: Data; t: T }) {
  if (!answers.length) return <p className="max-w-2xl text-sm">{t("analysis.noAnswers")}</p>;
  if (!chosen) return <p className="max-w-2xl text-sm">{t("analysis.notReadAll")}</p>;
  const { version, read, failed, valid } = chosen;
  const problems = [...new Set(answers.flatMap(({ problem }) => (problem ? [reasonText(t, problem)] : [])))];
  return (
    <div className="grid max-w-2xl gap-1 text-sm" data-testid="read">
      <p>{t("analysis.readOf", { done: read - failed, total: valid })} {failed > 0 && t("analysis.readFailed", { count: failed, reasons: problems.join("; ") })} {valid > read && t("analysis.readMissing", { count: valid - read })}</p>
      <p className="text-text-secondary">{t("analysis.readBy", { model: version.model, version: version.promptVersion })} {domains.untyped > 0 ? t("analysis.domainsUntyped", { count: domains.untyped }) : t("analysis.domainsTyped")}</p>
      <p className="text-text-secondary">{t("analysis.noReference")}</p>
    </div>
  );
}

export function Amount({ label, value, t, format }: { label: string; value: Value; t: T; format: Format }) {
  return (
    <div className="grid content-start gap-0.5 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      {value.state === "known" ? (
        <>
          <span className="figure text-base">{t("analysis.fraction", { hits: value.fraction.hits, of: value.fraction.of })}</span>
          {value.decided > 0 && <span className="text-text-secondary">{t("analysis.decidedOf", { count: value.decided })}</span>}
          {value.unclear > 0 && <span className="text-text-secondary">{t("analysis.cell.uncertain", { count: value.unclear })}</span>}
          {value.noise !== null && <span className="text-text-secondary">{t("analysis.noise", { points: format.number(value.noise * 100, { maximumFractionDigits: 0 }) })}</span>}
        </>
      ) : value.state === "rank" ? (
        <>
          <span className="text-text-secondary">{t("analysis.value.rank", RANK_NEEDS)}</span>
          <span className="text-text-secondary">{t("analysis.rankBasis", { hits: value.fraction.hits, of: value.fraction.of, cited: value.cited, platforms: value.platforms })}</span>
        </>
      ) : (
        <span className="text-text-secondary">{t(`analysis.value.${value.state}`)}</span>
      )}
      {!!value.unconfirmed && <span className="text-text-secondary">{t("analysis.unconfirmed", { count: value.unconfirmed })}</span>}
    </div>
  );
}

/** Two readings of the same answers of point zero, side by side. What differs may be the model, so nothing is counted from it. */
function ZeroVersions({ zero: { at, versions }, timeZone, t, format }: { zero: NonNullable<Awaited<ReturnType<typeof zeroVersions>>>; timeZone: string; t: T; format: Format }) {
  const rows = FIGURES.map((name) => ({ name, of: versions.map(({ figures }) => figures.find((one) => one.name === name)) })).filter(({ of }) => of.some(Boolean));
  return (
    <Panel variant="plain" title={t("analysis.zero.versions")} description={t("analysis.zero.versionsHelp")}>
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
function Counted({ name, data: { figures, report: { answers } }, siteId, back, measured, language, t, format }: { name: FigureName; data: Data; siteId: string; back: string; measured: string; language: string; t: T; format: Format }) {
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

/** Each question on each platform as a fraction. A field opens what was read in its answers. */
function Questions({ data: { measured, report: { answers } }, memory, here, language, t }: { data: Data; memory: boolean; here: string; language: string; t: T }) {
  const platforms = measured.platforms.filter(({ platform }) => !!ASKING[platform].memory === memory);
  const rows = [...new Map([...answers.map(({ questionId, position, question, basket }) => ({ id: questionId, position, text: question, basket })), ...platforms.flatMap(({ missing }) => missing)].map(({ id, position, text, basket }) => [id, { id, position, text, basket }])).values()].filter(({ basket }) => !memory || basket === "brand").sort((a, b) => BASKETS.indexOf(a.basket) - BASKETS.indexOf(b.basket) || a.position - b.position);
  if (!rows.length) return null;
  const title = t(memory ? "analysis.tableMemory" : "analysis.table");
  return (
    <Panel variant="plain" title={<span id={memory ? undefined : "questions-table"} tabIndex={-1}>{title}</span>} description={t(memory ? "analysis.tableMemoryHelp" : "analysis.tableHelp")}>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHead className="min-w-56">{t("analysis.question")}</TableHead>
            {platforms.map(({ platform }) => <TableHead key={platform} className="min-w-28 whitespace-normal">{t(`answers.platform.${platform}`)}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableHead scope="row" className="h-auto min-w-56 py-2 align-top text-sm font-normal whitespace-normal text-foreground">
                <span className="block text-xs text-muted-foreground">{t(`questions.baskets.${row.basket}`)}</span>
                <span className="[overflow-wrap:anywhere]">{code(row.position)} <span lang={language}>{row.text}</span></span>
              </TableHead>
              {platforms.map(({ platform, plan }) => <Cell key={platform} cell={plan?.state === "not_asked" ? null : cellOf(answers, measured, row.id, platform)} href={`${here}?question=${row.id}&platform=${platform}`} id={`${row.id}-${platform}`} name={`${code(row.position)}, ${t(`answers.platform.${platform}`)}`} t={t} />)}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

/** The fraction of one field, or null, and what is left out of it. */
export const cellText = (cell: ReturnType<typeof cellOf>, t: T) => ({
  fraction: cell.of > 0 ? t("analysis.fraction", { hits: cell.hits, of: cell.of }) : null,
  notes: (["none", "missing", "unread", "refused", "uncertain", "memory"] as const).flatMap((key) => (cell[key] ? [t(`analysis.cell.${key}`, { count: cell[key] })] : [])),
});
export const kindOf = ({ rival, type }: Data["domains"]["all"][number], t: T) => (rival ? t("analysis.rival", { name: rival }) : t(type ? `analysis.types.${type}` : "analysis.untyped"));

function Cell({ cell, href, id, name, t }: { cell: ReturnType<typeof cellOf> | null; href: string; id: string; name: string; t: T }) {
  const { fraction, notes } = cell ? cellText(cell, t) : { fraction: null, notes: [] };
  return (
    <TableCell className="h-auto py-2 align-top whitespace-normal">
      {!cell ? (
        <span className="text-text-secondary">{t("analysis.cell.notAsked")}</span>
      ) : (
        <>
          {cell.here.length > 0 ? (
            <Link id={`read-${id}`} href={href} scroll={false} aria-label={`${name}: ${[fraction ?? t("analysis.cell.noResult"), ...notes].join(", ")}`} className="inline-flex min-h-6 items-center underline underline-offset-4">{fraction ?? t("analysis.cell.noResult")}</Link>
          ) : (
            <span className="text-text-secondary">{t(cell.missing ? "analysis.cell.noData" : "analysis.cell.noAnswer")}</span>
          )}
          {notes.map((note) => <span key={note} className="block text-xs text-muted-foreground">{note}</span>)}
        </>
      )}
    </TableCell>
  );
}

function Claims({ claims, siteId, language, timeZone, t }: { claims: Claim[]; siteId: string; language: string; timeZone: string; t: T }) {
  const name = (platform: Platform) => t(`answers.platform.${platform}`);
  return (
    <Panel variant="plain" title={t("analysis.claims")} description={t("analysis.claimsHelp")}>
      {claims.length === 0 ? (
        <p className="text-sm text-text-secondary">{t("analysis.noClaims")}</p>
      ) : (
        <ul className="grid" data-testid="claims">
          {claims.slice(0, CLAIMS).map((one) => (
            <li key={`${one.in[0].answerId} ${one.in[0].key}`} data-row tabIndex={-1} className="grid gap-x-6 gap-y-3 border-b border-border py-3 text-sm @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="grid content-start gap-1">
                <Said one={one} language={language} />
                <p className="text-xs text-muted-foreground">{t("analysis.saidIn", { count: one.in.length, platforms: one.platforms.map(name).join(", ") })}</p>
              </div>
              <div className="grid content-start gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><VerdictBadge {...one} /><DecidedBy decided={one.decided} timeZone={timeZone} /></div>
                <Why {...one} />
                <Decide siteId={siteId} statements={one.in} about={one.value} verdict={one.verdict} isPrice={one.type === "price"} decided={!!one.decided} moves />
              </div>
            </li>
          ))}
        </ul>
      )}
      {claims.length > CLAIMS && <p className="pt-3 text-sm text-text-secondary">{t("analysis.claimsMore", { count: claims.length - CLAIMS })}</p>}
    </Panel>
  );
}

function Vacant({ free, answers, language, t }: { free: Data["vacant"]; answers: Data["report"]["answers"]; language: string; t: T }) {
  if (!free.length) return null;
  const text = (id: string) => answers.find(({ questionId }) => questionId === id)!.question;
  return (
    <Panel variant="plain" title={t("analysis.vacant")} description={t("analysis.vacantHelp")}>
      <Ledger label={t("analysis.vacant")} rows={free.map(({ questionId, position, hits, of }) => ({ key: questionId, label: <span className="[overflow-wrap:anywhere]">{code(position)} <span lang={language}>{text(questionId)}</span></span>, value: t("analysis.fraction", { hits, of }) }))} />
    </Panel>
  );
}

function Sources({ data: { domains: { all, own, rows }, report: { us: { host } } }, siteId, corrected, here, isOpened, measured, language, t }: { data: Data; here: string; isOpened: boolean; measured: string; language: string; siteId: string; corrected: Corrected; t: T }) {
  const text = (hits: number) => t("analysis.inAnswers", { hits, of: own.of });
  const cited = [
    ...(own.cited ? [{ key: "own", name: host, own: t("analysis.ownSite"), count: own.cited, text: text(own.cited) }] : []),
    ...all.map((one) => ({ key: one.host, name: one.host, detail: kindOf(one, t), count: one.answers, text: text(one.answers) })),
  ].toSorted((a, b) => b.count - a.count);
  const bars = cited.slice(0, BARS.most);
  return (
    <Panel variant="plain" title={t("analysis.sources")} description={`${t("metrics.domain_answers.what")} ${t("analysis.sourcesHelp")}`}>
      <div className="grid gap-4">
        {own.of > 0 && <p className="text-sm">{t("analysis.ownCited", own)} {own.found > 0 && t("analysis.ownFound", { count: own.found })}</p>}
        {bars.length >= BARS.least && <RankBars label={t("analysis.sources")} items={bars} emptyNote={t("analysis.noSources")} />}
        {cited.length > bars.length && <p className="text-sm text-text-secondary">{t("analysis.barsMore", { count: cited.length - bars.length })}</p>}
        {own.of > 0 && <p className="text-xs text-muted-foreground"><FigureLink metric="domain_answers" href={`${here}?figure=domain_answers`} /></p>}
        {all.length === 0 ? (
          <p className="text-sm text-text-secondary">{t("analysis.noSources")}</p>
        ) : (
          <ul className="grid" data-testid="domains">
            {all.slice(0, DOMAINS).map((one) => (
              <li key={one.host} className="grid gap-x-6 gap-y-2 border-b border-border py-3 text-sm @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @2xl:items-center">
                <div className="min-w-0"><LinkChip href={`https://${one.host}/`} newTab={t("register.newTab")}>{one.host}</LinkChip></div>
                <div className="grid">
                  <span className="tabular-nums">{text(one.answers)}</span>
                  <span className="text-text-secondary">{one.placed ? t("analysis.namedIn", { hits: one.named, of: one.placed }) : t("tools.noData")}</span>
                </div>
                {one.rival ? <span className="text-text-secondary @2xl:w-48">{t("analysis.rival", { name: one.rival })}</span> : <DomainType siteId={siteId} host={one.host} type={one.type} corrected={corrected} />}
              </li>
            ))}
          </ul>
        )}
        {all.length > DOMAINS && <p className="text-sm text-text-secondary">{t("analysis.domainsMore", { count: all.length - DOMAINS })}</p>}
      </div>
      {isOpened && own.of > 0 && (
        <FigureSheet metric="domain_answers" of={t("analysis.countedIn.answers", { count: `${own.of}` })} measured={measured} back={here}>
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
    </Panel>
  );
}

/** What the provider's database says, apart from our own measurement: it counts words in answers it once collected. */
function Database({ mentions, country, t, format, timeZone }: { mentions: Mention[]; country: string; t: T; format: Format; timeZone: string }) {
  if (!mentions.length) return null;
  const when = format.dateTime(new Date(Math.min(...mentions.map(({ at }) => at.getTime()))), { dateStyle: "medium", timeZone });
  return (
    <Panel variant="plain" title={t("analysis.database")} description={`${t("metrics.database_mentions.what")} ${t("analysis.databaseHelp", { when, country })}`}>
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
    </Panel>
  );
}
