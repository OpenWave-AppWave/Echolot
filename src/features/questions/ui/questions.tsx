import { and, asc, desc, eq } from "drizzle-orm";
import { useFormatter, useTranslations } from "next-intl";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Ledger } from "@/components/ledger";
import { SectionTabs } from "@/components/section-tabs";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { money } from "@/lib/metrics";
import { db, withoutQueryValues } from "@/platform/db/client";
import { BASKETS, code, isSetAside, isWorking } from "@/platform/db/question-kinds";
import { run, runStep } from "@/platform/db/schema";
import { STEP_NUMBERS, STEPS } from "@/platform/runs/path";
import { alreadyMeasured } from "@/platform/runs/start-run";
import { Conclusion } from "@/platform/shell/calm";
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
import { Sourced } from "./source-line";

const SEARCHED = 5;
type Phrases = Awaited<ReturnType<typeof phrasesOf>>;

const PARTS = ["map", "set", "bank"] as const;
type Part = (typeof PARTS)[number];
/** The address is typed by anybody: what it does not say well is as if it said nothing. */
const ASKED = z.object({ part: z.enum(PARTS).optional().catch(undefined), topic: z.string().optional().catch(undefined), subject: z.string().optional().catch(undefined), figure: z.string().optional().catch(undefined) });
/** What an address without a part asks for: a sheet stands over the part it belongs to. */
const partOf = ({ part, topic, subject, figure }: z.infer<typeof ASKED>): Part | undefined => part ?? (figure === "phrase_demand" || figure === "phrase_cpc" ? "bank" : topic || subject || figure ? "map" : undefined);

/** What stands around the map. `head`: what the page says first while there is no map. `other`: the part that is shown in place of the map. `end`: the quiet way on. */
export type Frame = { head?: ReactNode; step?: ReactNode; tabs?: ReactNode; other?: ReactNode; end?: ReactNode };
type Shown = {
  id: string;
  search: Record<string, string | string[] | undefined>;
  /** What comes next on the way of the site, while nothing is to be done here. */
  nextStep: ReactNode;
  /** The same as a link, once the site was measured. */
  quietStep?: ReactNode;
  /** What the website and the assistants do with the questions of the bank; other features know it, and whether there is anything to show. */
  map: (topics: (BankTopic & { aside: boolean })[], frame: (isMapped: boolean) => Frame) => ReactNode;
  startAudit: NonNullable<ComponentProps<typeof Editor>["startAudit"]>;
  estimate: ReactNode;
};

/** The questions of customers in three parts: what is done with them, the set that is measured, and the bank behind it. */
export async function Questions({ id, search, nextStep, quietStep, map, startAudit, estimate }: Shown) {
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
  const format = await getFormatter();
  const progress = held ? <p className="max-w-[56ch] text-sm">{t("questions.held")}</p> : works && <RunProgress steps={steps} starting={t("questions.starting")} expect={t("questions.expect")} />;
  const empty = !draft && !approved && !works && (
    <EmptyState
      title={t(none || !last ? "questions.title" : "questions.failed")}
      description={none ? t("questions.noServices") : `${t(last ? "questions.failedHelp" : "questions.intro")} ${t("questions.cost")}`}
      action={none ? <Link href={`/sites/${id}/settings`} className={buttonVariants()}>{t("questions.toSettings")}</Link> : <Collect siteId={id} />}
    />
  );
  const step = <p className="max-w-[56ch] text-sm" data-testid="step">{t(isMeasured ? "addSite.stepQuestionsMeasured" : "addSite.stepQuestions", { number: STEP_NUMBERS.questions, of: STEPS })}</p>;
  const here = `/sites/${id}/questions`;
  const searched = (
    <div className="grid min-w-0">
      <Offers offers={offersOf(firm.services, current(phrases, firm))} phrases={current(phrases, firm)} timeZone={firm.timeZone} here={here} opened={search.figure} />
      <Searched phrases={current(phrases, firm)} timeZone={firm.timeZone} language={firm.language} />
    </div>
  );
  if (!draft && !approved && !topics.length) return <div className="grid w-full max-w-work min-w-0 gap-10">{empty}{progress}{step}{searched}</div>;

  const title = draft ? t("questions.draft", { version: draft.version }) : approved && t("questions.approved", { version: approved.version, when: format.dateTime(approved.approvedAt!, { dateStyle: "long", timeZone: firm.timeZone }) });
  const set = (isMapped: boolean) => (
    <>
      {empty}
      {draft && (
        <>
          <div className="grid gap-2">
            {isMapped && <h2 className="text-base font-medium">{title}</h2>}
            {step}
            <p className="max-w-[56ch] text-sm text-text-secondary">{t("questions.draftHelp")}</p>
            {approved && <p className="max-w-[56ch] text-sm text-text-secondary">{t("questions.versions", { version: approved.version, next: draft.version })}</p>}
            {draft.wordedBy === "patterns" && <p className="max-w-[56ch] text-sm">{t("questions.patterns")}</p>}
          </div>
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
        </>
      )}
      {!draft && approved && <Approved set={approved} title={isMapped ? title : null} out={out} siteId={id} language={firm.language} />}
    </>
  );
  const frame = (isMapped: boolean): Frame => {
    const isDone = isMapped && !!isMeasured;
    const part = partOf(ASKED.parse(search)) ?? (isDone && !draft ? "map" : "set");
    const tab = (one: Part) => `${here}?part=${one}`;
    return {
      head: title && <Conclusion>{title}</Conclusion>,
      step: approved && !draft && !isDone && nextStep,
      tabs: <SectionTabs label={t("map.tabs")} current={tab(part)} tabs={PARTS.map((one) => ({ href: tab(one), label: t(`map.tab.${one}`), count: one === "set" ? (draft ?? approved)?.questions.length : one === "bank" ? bank.length : undefined }))} />,
      other: part === "set" ? set(isMapped) : part === "bank" && (
        <>
          <Bank siteId={id} language={firm.language} topics={bank} out={out} used={new Set((draft ?? approved)?.questions.map(({ topicId }) => topicId))} isAlone />
          {searched}
          {!draft && approved && !works && !none && <CollectAgain siteId={id} effect={t("questions.again.version", { next: approved.version + 1 })} />}
        </>
      ),
      end: isDone && !draft && quietStep,
    };
  };
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {progress}
      {map(all.map((one) => ({ ...one, aside: isSetAside(one.scope) })), frame)}
    </div>
  );
}

/** The set that is measured. `title`: null when the page says it already. */
function Approved({ set, title, out, siteId, language }: { language: string; set: SetWithQuestions; title: ReactNode; out: OutTopic[]; siteId: string }) {
  const t = useTranslations("questions");
  return (
    <div className="grid min-w-0 gap-6" data-testid="approved">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          {title && <h2 className="text-base font-medium">{title}</h2>}
          <p className="max-w-[56ch] text-xs text-muted-foreground">{t("approvedHelp")} {t("versions", { version: set.version, next: set.version + 1 })}</p>
        </div>
        <NewVersion siteId={siteId} />
      </div>
      {BASKETS.map((basket) => {
        const here = set.questions.filter((one) => one.basket === basket);
        if (!here.length) return null;
        return (
          <section key={basket} className="grid gap-1">
            <h3 className="text-xs font-medium text-text-secondary">{t("basketTotal", { name: t(`baskets.${basket}`), count: here.length })}</h3>
            <ol className="grid">
              {here.map((one) => (
                <li key={one.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)] border-b border-border py-2">
                  <span className="font-mono text-xs leading-7 text-muted-foreground">{code(one.position)}</span>
                  <div className="min-w-0">
                    <Sourced text={one.text} language={language} from={one} />
                    {out.map(({ id, scope }) => scope && id === one.topicId && <p key={id} className="text-xs">{t("asideInApproved", { why: t(`scopes.${scope}`) })}</p>)}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        );
      })}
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
function Searched({ phrases, timeZone, language }: { phrases: Phrases; timeZone: string; language: string }) {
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
                <TableCell lang={language} className="whitespace-normal [overflow-wrap:anywhere]">{one.text}</TableCell>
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
