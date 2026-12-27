import { and, asc, desc, eq } from "drizzle-orm";
import { useFormatter, useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Ledger } from "@/components/ledger";
import { Panel } from "@/components/panel";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money } from "@/lib/metrics";
import { db, withoutQueryValues } from "@/platform/db/client";
import { BASKETS, code, isSetAside, isWorking } from "@/platform/db/question-kinds";
import { run, runStep } from "@/platform/db/schema";
import { STEP_NUMBERS, STEPS } from "@/platform/runs/path";
import { alreadyMeasured } from "@/platform/runs/start-run";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { RunProgress } from "@/platform/shell/run-progress";
import { demandOf } from "@/platform/db/question-kinds";
import { current, demandFor } from "../demand";
import { firmNow } from "../firm";
import { type Offer, leads, offersOf } from "../offer";
import { setsOf, type SetWithQuestions, topicsOf } from "../sets";
import { phrasesOf } from "../topics";
import { Bank, type BankTopic, type OutTopic } from "./bank";
import { Collect, CollectAgain, NewVersion } from "./buttons";
import { Editor } from "./editor";
import { Fold } from "./fold";
import { SourceLine } from "./source-line";

const SEARCHED = 5;
type Phrases = Awaited<ReturnType<typeof phrasesOf>>;

/** The set of questions of a site: how it is made, the draft, the approved version, and the bank behind them. */
export async function Questions({ id, search, nextStep, map, startAudit, estimate }: { id: string; search: Record<string, string | string[] | undefined>; /** What comes next on the way of the site, while nothing is to be done here. */ nextStep: ReactNode; /** What the website and the assistants do with the questions of the bank; other features know it. */ map: (topics: (BankTopic & { aside: boolean })[]) => ReactNode; startAudit: NonNullable<ComponentProps<typeof Editor>["startAudit"]>; estimate: ReactNode }) {
  if (!z.uuid().safeParse(id).success) notFound();
  const t = await getTranslations();
  const firm = await withoutQueryValues(firmNow(id));
  if (!firm) return <div className="w-full max-w-work">{nextStep}</div>;
  const [[last], { draft, approved }, topics, phrases, isMeasured] = await withoutQueryValues(Promise.all([
    db.select().from(run).where(and(eq(run.siteId, id), eq(run.kind, "questions"))).orderBy(desc(run.createdAt)).limit(1),
    setsOf(id),
    topicsOf(id),
    phrasesOf(id, firm),
    db.transaction(alreadyMeasured(id)),
  ]));
  const steps = last ? await withoutQueryValues(db.select().from(runStep).where(eq(runStep.runId, last.id)).orderBy(asc(runStep.position))) : [];
  const works = Boolean(last && (last.status === "queued" || last.status === "running" || last.status === "waiting"));
  // A step that waits needs a person: a tool is not connected or was stopped.
  const held = works && steps.some(({ status }) => status === "waiting");
  const all = topics.map((one) => ({ id: one.id, question: one.question, subject: one.subject, service: one.service, source: one.source, sourceText: one.sourceText, demand: demandFor(one, phrases), scope: one.scope }));
  // Work starts from the working list; what was measured before is shown until a question is set aside.
  const bank: BankTopic[] = all.filter(({ scope }) => isWorking(scope));
  const out = all.filter(({ scope }) => !isWorking(scope)) as OutTopic[];
  const none = firm.services.length === 0;
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {approved && !draft ? nextStep : <p className="max-w-[56ch] text-sm" data-testid="step">{t(isMeasured ? "addSite.stepQuestionsMeasured" : "addSite.stepQuestions", { number: STEP_NUMBERS.questions, of: STEPS })}</p>}
      {!draft && !approved && !works && (
        <EmptyState
          title={t(none || !last ? "questions.title" : "questions.failed")}
          description={none ? t("questions.noServices") : `${t(last ? "questions.failedHelp" : "questions.intro")} ${t("questions.cost")}`}
          action={none ? <Link href={`/sites/${id}/settings`} className={buttonVariants()}>{t("questions.toSettings")}</Link> : <Collect siteId={id} />}
        />
      )}
      {held ? <p className="max-w-[56ch] text-sm">{t("questions.held")}</p> : works && <RunProgress steps={steps} starting={t("questions.starting")} expect={t("questions.expect")} />}
      {draft && (
        <div className="grid gap-2">
          <h2 className="text-base font-medium">{t("questions.draft", { version: draft.version })}</h2>
          <p className="max-w-[56ch] text-sm text-text-secondary">{t("questions.draftHelp")}</p>
          {approved && <p className="max-w-[56ch] text-sm text-text-secondary">{t("questions.versions", { version: approved.version, next: draft.version })}</p>}
          {draft.wordedBy === "patterns" && <p className="max-w-[56ch] text-sm">{t("questions.patterns")}</p>}
        </div>
      )}
      {draft && (
        <Editor
          siteId={id}
          firm={{ brands: firm.brands, services: firm.services, competitors: firm.competitors, language: firm.language }}
          topics={bank}
          out={out}
          works={works}
          startAudit={isMeasured ? null : startAudit}
          estimate={isMeasured ? null : estimate}
          set={{
            id: draft.id, version: draft.version, seen: draft.editedAt?.toISOString() ?? null, before: approved?.version ?? null,
            rows: draft.questions.map(({ id: questionId, topicId, text, basket, service, source, sourceText, demand }) => ({ questionId, topicId, text, basket, service, source, sourceText, demand })),
          }}
        />
      )}
      {!draft && approved && map(all.map((one) => ({ ...one, aside: isSetAside(one.scope) })))}
      <div className="grid min-w-0">
        {!draft && approved && <Approved set={approved} out={out} siteId={id} timeZone={firm.timeZone} />}
        {!draft && (approved || topics.length > 0) && <Bank siteId={id} topics={bank} out={out} used={new Set(approved?.questions.map(({ topicId }) => topicId))} />}
        <Offers offers={offersOf(firm.services, current(phrases, firm))} phrases={current(phrases, firm)} timeZone={firm.timeZone} here={`/sites/${id}/questions`} opened={search.figure} />
        <Searched phrases={current(phrases, firm)} timeZone={firm.timeZone} />
      </div>
      {!draft && approved && !works && !none && <CollectAgain siteId={id} effect={t("questions.again.version", { next: approved.version + 1 })} />}
    </div>
  );
}

function Approved({ set, out, siteId, timeZone }: { set: SetWithQuestions; out: OutTopic[]; siteId: string; timeZone: string }) {
  const [t, format] = [useTranslations("questions"), useFormatter()];
  return (
    <div className="grid min-w-0 gap-4" data-testid="approved">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-medium">{t("approved", { version: set.version, when: format.dateTime(set.approvedAt!, { dateStyle: "long", timeZone }) })}</h2>
        <NewVersion siteId={siteId} />
      </div>
      <Fold title={t("approvedList", { count: set.questions.length })}>
        <div className="grid gap-2">
          <p className="max-w-[56ch] text-sm text-text-secondary">{t("approvedHelp")}</p>
          <p className="max-w-[56ch] text-sm text-text-secondary">{t("versions", { version: set.version, next: set.version + 1 })}</p>
        </div>
        {BASKETS.map((basket) => {
          const here = set.questions.filter((one) => one.basket === basket);
          return (
            <Panel key={basket} variant="plain" headingLevel={3} title={t("basketTotal", { name: t(`baskets.${basket}`), count: here.length })}>
              <ol className="grid">
                {here.map((one) => (
                  <li key={one.id} className="grid gap-x-2 gap-y-1 border-b border-border py-3 @2xl:grid-cols-[3rem_minmax(0,1fr)]">
                    <span className="font-mono text-xs leading-5 text-muted-foreground">{code(one.position)}</span>
                    <div className="grid gap-1">
                      <p className="text-sm font-medium [overflow-wrap:anywhere]">{one.text}</p>
                      <SourceLine {...one} />
                      {out.map(({ id, scope }) => scope && id === one.topicId && <p key={id} className="text-xs">{t("asideInApproved", { why: t(`scopes.${scope}`) })}</p>)}
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          );
        })}
      </Fold>
    </div>
  );
}

const LISTED = 30;
/** One sentence for each service, by demand. Without a count nothing is said about it. */
function Offers({ offers, phrases, timeZone, here, opened }: { offers: Offer[]; phrases: Phrases; timeZone: string; here: string; opened: unknown }) {
  const [t, format] = [useTranslations(), useFormatter()];
  if (!offers.length) return null;
  const read = phrases.filter(({ readAt }) => readAt);
  const when = read.length ? format.dateTime(new Date(Math.min(...read.map(({ readAt }) => readAt!.getTime()))), { dateStyle: "medium", timeZone }) : null;
  const said = (one: Offer) => {
    if (one.state === "asked") return `${t("offers.asked", { phrase: one.phrase, median: one.median })} ${one.cpc ? t("offers.cpc", { cpc: money(format, one.cpc) }) : t("offers.noCpc")}`;
    if (one.state === "season") return t("offers.season", { phrase: one.phrase, months: one.months, of: one.of, most: one.most });
    return t(`offers.${one.state}`, { count: one.phrases });
  };
  const metric = opened === "phrase_demand" || opened === "phrase_cpc" ? opened : null;
  const month = ({ year, month: of, volume }: { year: number; month: number; volume: number }) => `${format.dateTime(new Date(Date.UTC(year, of - 1, 15)), { month: "short", year: "numeric", timeZone: "UTC" })}: ${format.number(volume)}`;
  const rows = metric === "phrase_cpc"
    ? read.toSorted((a, b) => (b.cpc ?? -1) - (a.cpc ?? -1)).map((one) => ({ one, value: one.cpc ? money(format, one.cpc) : t("audit.noData"), months: [] }))
    : read.map((one) => ({ one, median: demandOf(one.months)?.median ?? null, months: one.months.toSorted((a, b) => a.year - b.year || a.month - b.month) })).sort((a, b) => (b.median ?? -1) - (a.median ?? -1)).map(({ median, ...row }) => ({ ...row, value: median === null ? t("audit.noData") : format.number(median) }));
  return (
    <Fold title={t("offers.folded", { count: offers.length })} isOpen={metric !== null}>
      <div className="min-w-0">
        <p className="pb-2 text-xs text-muted-foreground">{[t("offers.help"), t("metrics.phrase_demand.what"), t("metrics.phrase_cpc.what"), ...(when ? [t("questions.asOf", { when })] : [])].join(" ")}</p>
        <ol className="grid max-w-[56ch]" data-testid="offers">
          {offers.map((one, i) => (
            <li key={one.service} className="grid gap-1 border-b border-border py-3 text-sm [overflow-wrap:anywhere]">
              <span className="font-medium">{one.service}</span>
              <span className={one.state === "unknown" ? "text-text-secondary" : undefined}>{i === 0 && leads(offers) && `${t("offers.first")} `}{said(one)}</span>
            </li>
          ))}
        </ol>
        {read.length > 0 && <p className="flex flex-wrap gap-x-4 pt-3 text-xs text-muted-foreground">{(["phrase_demand", "phrase_cpc"] as const).map((one) => <span key={one}>{t(`metrics.${one}.name`)}: <FigureLink metric={one} href={`${here}?figure=${one}`} /></span>)}</p>}
        {metric && (
          <FigureSheet metric={metric} of={t("figure.phrases", { count: read.length })} measured={when} back={here}>
            {rows.length ? <Ledger rows={rows.slice(0, LISTED).map(({ one, value, months }) => ({ key: one.id, label: <span className="grid [overflow-wrap:anywhere]">{one.text}{months.length > 0 && <span className="text-xs text-muted-foreground">{months.map(month).join(", ")}</span>}</span>, value }))} /> : <p className="text-sm text-text-secondary">{t("audit.noData")}</p>}
            {rows.length > LISTED && <p className="text-sm text-text-secondary">{t("figure.shown", { shown: LISTED, total: rows.length })}</p>}
          </FigureSheet>
        )}
      </div>
    </Fold>
  );
}

/** The phrases people search most, as numbers of the whole country. "No data" is said only when it was asked for. */
function Searched({ phrases, timeZone }: { phrases: Phrases; timeZone: string }) {
  const [t, format] = [useTranslations(), useFormatter()];
  const known = phrases.flatMap((one) => { const demand = one.readAt && demandOf(one.months); return demand ? [{ ...one, median: demand.median, readAt: one.readAt! }] : []; }).sort((a, b) => b.median - a.median);
  if (!known.length) return phrases.some(({ readAt }) => readAt) ? <Fold title={t("questions.searched")}><p className="max-w-[56ch] text-sm">{t("questions.noVolume")}</p></Fold> : null;
  const when = format.dateTime(new Date(Math.min(...known.map(({ readAt }) => readAt.getTime()))), { dateStyle: "medium", timeZone });
  return (
    <Fold title={t("questions.searchedFolded", { count: known.length })}>
      <div className="min-w-0">
        {known.length > SEARCHED && <p className="pb-2 text-xs">{t("questions.searchedTop", { count: SEARCHED })}</p>}
        <p className="pb-2 text-xs text-muted-foreground">{`${t("metrics.phrase_demand.what")} ${t("metrics.ai_demand.what")} ${t("questions.asOf", { when })}`}</p>
        <Table aria-label={t("questions.searched")}>
          <TableHeader>
            <TableRow>
              <TableHead>{t("questions.phrase")}</TableHead>
              <TableHead className="text-right whitespace-normal">{t("metrics.phrase_demand.name")}</TableHead>
              <TableHead className="text-right whitespace-normal">{t("metrics.ai_demand.name")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {known.slice(0, SEARCHED).map((one) => (
              <TableRow key={one.id}>
                <TableCell className="whitespace-normal [overflow-wrap:anywhere]">{one.text}</TableCell>
                <TableCell className="text-right tabular-nums">{format.number(one.median)}</TableCell>
                <TableCell className="text-right whitespace-normal tabular-nums">{one.aiVolume === null ? t(`questions.aiStates.${one.aiVolumeState}`) : format.number(one.aiVolume)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Fold>
  );
}
