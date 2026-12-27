import { cn } from "cn";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { LiveFilterForm } from "@/components/live-filter-form";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { TideProgress } from "@/components/tide-progress";
import { buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import { withoutQueryValues } from "@/platform/db/client";
import type { RunKind } from "@/platform/db/schema";
import { code } from "@/platform/db/question-kinds";
import { reasonText } from "@/platform/providers/reasons";
import { Conclusion, ShareBar, WhereFrom } from "@/platform/shell/calm";
import { answerNow } from "../analysis/judged";
import { markOf } from "../analysis/matrix";
import { collectedOf, timesOf } from "../coverage";
import { answersOf, lastMeasured, type Measured, oneAnswer, siteNow } from "../reports";
import { AddressSheet } from "@/platform/shell/address-sheet";
import { STACKED } from "./claims";
import { Evidence } from "./evidence";
import { analysisNow } from "./now";
import { Reading } from "./reading";
import { Square } from "./squares";

const PAGE = 15;
const MOST = 70;
/** shortcut: all answers of a measurement are read to filter them, some hundreds of short rows; needs a query of its own when one asks thousands. */
const EVERY = 5000;
/** What an answer says of the firm, in the words of the table of questions. */
const RESULTS = ["hit", "miss", "describes", "describesNot", "gap"] as const;
/** The address is typed by anybody: what it does not say well is as if it said nothing. `question`: its place in the set. */
const SHOWN = z.object({ platform: z.enum(PLATFORMS).optional().catch(undefined), question: z.coerce.number().int().min(1).optional().catch(undefined), outcome: z.enum(RESULTS).optional().catch(undefined), show: z.coerce.number().int().min(1).max(MOST).catch(1), answer: z.uuid().optional().catch(undefined) });
type At = Partial<z.infer<typeof SHOWN>>;

/** What the assistants answered in the last measurement: how much of it is there, and each answer with its evidence. */
export async function Answers({ id, search, nextStep }: { id: string; search: Record<string, string | string[] | undefined>; /** What comes next on the way of the site. */ nextStep: ReactNode }) {
  if (!z.uuid().safeParse(id).success) notFound();
  const shown = SHOWN.parse(search);
  const [t, format, site, measured, opened] = await Promise.all([getTranslations(), getFormatter(), siteNow(id), withoutQueryValues(lastMeasured(id)), shown.answer ? withoutQueryValues(oneAnswer(id, shown.answer)) : null]);
  if (!site) notFound();
  const { timeZone } = site;
  const read = opened?.state === "valid" ? await withoutQueryValues(answerNow(id, opened.id, opened.runId)) : null;
  const address = (to: At) => {
    const query = new URLSearchParams(Object.entries(to).flatMap(([name, value]) => (value && value !== 1 ? [[name, `${value}`]] : []))).toString();
    return `/sites/${id}/ai/answers${query ? `?${query}` : ""}`;
  };
  const here = { ...shown, answer: undefined };
  const sheet = opened && (
    <AddressSheet key={opened.id} id={opened.id} name={`${code(opened.position)} ${opened.question}`} title={<>{code(opened.position)} <span lang={opened.language}>{opened.question}</span></>} about={aboutOf(t, opened, opened.runKind)} back={address(here)}>
      {read && <Reading siteId={id} answer={read} timeZone={timeZone} language={opened.language} about={aboutOf(t, opened, opened.runKind)} />}
      <Evidence answer={opened} timeZone={timeZone} />
    </AddressSheet>
  );
  if (!measured)
    return (
      <div className="grid w-full max-w-work gap-10">
        {nextStep}
        <div id="answers-list" tabIndex={-1}>
          <EmptyState title={t("answers.title")} description={t("answers.help")} />
        </div>
        {sheet}
      </div>
    );

  const { run, version, steps, works, platforms } = measured;
  const asked = platforms.filter(({ plan }) => plan?.state !== "not_asked");
  // A platform that is not asked has no list of its own.
  const platform = asked.find((one) => one.platform === shown.platform)?.platform;
  const [{ rows }, data] = await Promise.all([withoutQueryValues(answersOf(run.id, undefined, EVERY)), analysisNow(id)]);
  const reads = new Map((data?.measured.run.id === run.id ? data.report.answers : []).map((one) => [one.id, one]));
  const resultOf = (row: Row): (typeof RESULTS)[number] => {
    const one = reads.get(row.id);
    const mark = one ? markOf(one, measured) : "gap";
    return mark === "gap" || row.basket !== "brand" ? mark : mark === "hit" ? "describes" : "describesNot";
  };
  const results = rows.map((row) => ({ ...row, result: resultOf(row) }));
  const questions = [...new Map(rows.map(({ position, question }) => [position, question]))].sort(([a], [b]) => a - b);
  const question = questions.some(([position]) => position === shown.question) ? shown.question : undefined;
  const found = results.filter((row) => (!platform || row.platform === platform) && (!question || row.position === question) && (!shown.outcome || row.result === shown.outcome));
  const isFiltered = !!(platform || question || shown.outcome);
  const { total, collected } = collectedOf(platforms);
  const prepared = steps.find(({ key }) => key === "prepare_answers")?.status === "done";
  // A step that waits needs a person: a tool is not connected or was stopped.
  const held = works && steps.some(({ status }) => status === "waiting");
  const day = (at: Date) => format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone });
  const clear = <Link href={address({})} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("filters.clear")}</Link>;
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-10">
      <div className="grid gap-3">
        <Conclusion>{works ? t(`score.conclusion.${held ? "waits" : "running"}`) : collected ? t("answers.said", { hits: collected, of: total }) : t("analysis.noAnswers")}</Conclusion>
        <p className="text-xs text-muted-foreground first-letter:uppercase" data-testid="freshness">{t("answers.run", { kind: t(`runs.kinds.${run.kind}`), when: format.dateTime(run.createdAt, { dateStyle: "long", timeZone }) })}</p>
        {run.status === "failed" && <StatusLine tone="error" items={[t("answers.stopped")]} />}
        {held ? <StatusLine tone="stale" items={[t("answers.held")]} /> : works && <TideProgress className="max-w-100 pt-2" label={t(prepared ? "answers.asking" : "answers.starting")} value={prepared ? collected : undefined} of={prepared ? total : undefined} figure={prepared ? t("answers.collected", { done: collected, total }) : undefined} expect={t("answers.expect")} />}
      </div>
      <Panel variant="plain" title={t("answers.byAssistant")}>
        <ul className="grid gap-x-8 gap-y-4 @3xl/main:grid-cols-2" data-testid="platforms">
          {/* What nobody asks goes last. */}
          {platforms.toSorted((a, b) => Number(a.plan?.state === "not_asked") - Number(b.plan?.state === "not_asked")).map((one) => (
            <PlatformRow key={one.platform} one={one} works={works} kind={run.kind} t={t} />
          ))}
        </ul>
      </Panel>
      <Panel variant="plain" title={<span id="answers-list" tabIndex={-1}>{t("answers.list")}</span>}>
        <div className="grid min-w-0 grid-cols-1 gap-5">
          {rows.length > 0 && (
            <div className="grid gap-3 text-sm">
              <LiveFilterForm className="grid gap-x-4 gap-y-3 @xl/main:grid-cols-3">
                <Filter name="platform" label={t("answers.filter")} value={platform} all={t("answers.all")} options={asked.map((one) => ({ value: one.platform, label: t(`answers.platform.${one.platform}`) }))} />
                <Filter name="question" label={t("analysis.question")} value={question ? `${question}` : undefined} all={t("answers.find.allQuestions")} options={questions.map(([position, words]) => ({ value: `${position}`, label: `${code(position)} ${words}` }))} />
                <Filter name="outcome" label={t("answers.find.outcome")} value={shown.outcome} all={t("answers.find.allOutcomes")} options={RESULTS.map((value) => ({ value, label: t(`analysis.whom.${value}`) }))} />
              </LiveFilterForm>
              {isFiltered && found.length > 0 && <p>{clear}</p>}
            </div>
          )}
          {found.length ? (
            <Table role="table" aria-label={t("answers.list")} data-testid="answers">
              <TableHeader role="rowgroup" className="@max-3xl:hidden">
                <TableRow role="row">
                  <TableHead role="columnheader" scope="col">{t("answers.answeredAt")}</TableHead>
                  <TableHead role="columnheader" scope="col">{t("answers.filter")}</TableHead>
                  <TableHead role="columnheader" scope="col" className="w-full">{t("analysis.question")}</TableHead>
                  <TableHead role="columnheader" scope="col">{t("answers.find.outcome")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="@max-3xl:block">
                {found.slice(0, PAGE * shown.show).map((row) => {
                  const mark = row.result === "gap" ? "gap" : row.result === "hit" || row.result === "describes" ? "hit" : "miss";
                  const more = [t(`questions.baskets.${row.basket}`), ...timeOf(t, row, run.kind), ...(row.attempt > 1 ? [t("answers.second")] : [])].join(", ");
                  return (
                    <TableRow key={row.id} role="row" className="@max-3xl:grid @max-3xl:grid-cols-[minmax(0,1fr)_auto] @max-3xl:gap-x-4 @max-3xl:gap-y-1 @max-3xl:py-3">
                      <TableCell role="cell" className={cn(STACKED, "text-muted-foreground @max-3xl:order-2 @max-3xl:text-xs")}>{day(row.answeredAt)}</TableCell>
                      <TableCell role="cell" className={cn(STACKED, "@max-3xl:order-1")}>{t(`answers.platform.${row.platform}`)}</TableCell>
                      <TableHead role="rowheader" scope="row" className={cn(STACKED, "h-auto py-2 text-sm whitespace-normal text-foreground [overflow-wrap:anywhere] @max-3xl:order-3 @max-3xl:col-span-2")}>
                        <Link id={`read-${row.id}`} href={address({ ...here, answer: row.id })} scroll={false} className="inline-block min-h-6 underline-offset-4 hover:underline focus-visible:underline">
                          {code(row.position)} <span lang={site.language ?? undefined}>{row.question}</span>
                          <span className="sr-only">, {t(`answers.platform.${row.platform}`)}, {more}</span>
                        </Link>
                        <span aria-hidden className="block text-xs font-normal text-muted-foreground @3xl:ml-3 @3xl:inline">{more}</span>
                      </TableHead>
                      <TableCell role="cell" className={cn(STACKED, "h-auto @max-3xl:order-4 @max-3xl:col-span-2")}>
                        <span className="inline-flex items-center gap-2"><Square mark={mark} />{t(`analysis.whom.${row.result}`)}</span>
                        {row.state !== "valid" && <span className="block max-w-60 text-xs whitespace-normal text-muted-foreground">{row.state === "none" ? t("answers.state.none") : t("answers.state.error", { reason: reasonText(t, row.reason) })}</span>}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-text-secondary">{rows.length && isFiltered ? <>{t("answers.find.nothing")} {clear}</> : t(works ? "answers.none" : "answers.noneEnded")}</p>
          )}
          {found.length > PAGE * shown.show && shown.show < MOST && <Link href={address({ ...here, show: shown.show + 1 })} scroll={false} className={`${buttonVariants({ variant: "secondary" })} justify-self-start`}>{t("answers.more")}</Link>}
        </div>
      </Panel>
      {nextStep}
      <WhereFrom>
        <p>{t("metrics.answers_collected.what")}</p>
        <p>{t("answers.noMemory")} {t("answers.version", { version })}</p>
      </WhereFrom>
      {sheet}
    </div>
  );
}

/** One list to narrow the answers with. */
function Filter({ name, label, value, all, options }: { name: string; label: string; value?: string; all: string; options: { value: string; label: string }[] }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Select id={name} name={name} defaultValue={value ?? ""} markActive options={[{ value: "", label: all }, ...options]} />
    </div>
  );
}

type T = Awaited<ReturnType<typeof getTranslations<never>>>;
type Row = Awaited<ReturnType<typeof answersOf>>["rows"][number];

/** Which answer to the same question it is, when the question is asked more than once. */
const timeOf = (t: T, { basket, repetition }: Pick<Row, "basket" | "repetition">, kind: RunKind) => (timesOf(basket, kind) > 1 ? [t("answers.time", { repetition, times: timesOf(basket, kind) })] : []);
const aboutOf = (t: T, row: Pick<Row, "platform" | "basket" | "repetition" | "attempt">, kind: RunKind) =>
  [t(`answers.platform.${row.platform}`), t(`questions.baskets.${row.basket}`), ...timeOf(t, row, kind), ...(row.attempt > 1 ? [t("answers.second")] : [])].join(", ");

/** What a platform still owes and what it will not give any more. While it works, what is not there yet is not missing. */
function standing({ missing, step }: Measured["platforms"][number], works: boolean) {
  const over = !works || step?.status === "failed" || step?.status === "done";
  const lost = over ? missing : missing.filter(({ reason }) => reason);
  return { lost, waiting: missing.length - lost.length };
}

/** What one platform gave: a bar for how much, never for how well. Why an answer is missing opens under it. */
function PlatformRow({ one, works, kind, t }: { one: Measured["platforms"][number]; works: boolean; kind: RunKind; t: T }) {
  const { platform, asked, valid, none, plan, step } = one;
  const { lost, waiting } = standing(one, works);
  const failed = step?.status === "failed" && step.errorCode && step.errorCode !== "incomplete" ? reasonText(t, step.errorCode) : null;
  const isAsked = plan?.state !== "not_asked";
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] content-start items-baseline gap-x-4 gap-y-1.5 text-sm">
      <div className="[overflow-wrap:anywhere]"><h3 className="inline font-medium">{t(`answers.platform.${platform}`)}</h3>{plan?.model && <span className="text-xs text-muted-foreground"> {plan.model}</span>}</div>
      {isAsked ? (
        <>
          <span className="tabular-nums">{asked ? t("analysis.fraction", { hits: valid + none.length, of: asked }) : t("audit.noData")}</span>
          <div className="col-span-2"><ShareBar value={valid + none.length} of={asked} /></div>
          <div className="col-span-2 grid gap-1 text-xs text-muted-foreground empty:hidden">
            {none.length > 0 && <p>{t("answers.overviewNone", { count: none.length })}</p>}
            {waiting > 0 && <p>{t("answers.waiting", { count: waiting })}</p>}
            {failed && !lost.length && <p>{failed}</p>}
            {lost.length > 0 && (
              <details>
                <summary className="min-h-6 w-fit cursor-pointer py-0.5 text-text-secondary">{t("answers.missing", { count: lost.length })}</summary>
                {failed && <p>{failed}</p>}
                <ul className="grid gap-1 pt-1">
                  {lost.map((ask) => (
                    <li key={`${ask.id}-${ask.repetition}`}>{t("answers.missingOne", { question: [code(ask.position), ...timeOf(t, ask, kind)].join(", "), reason: ask.reason ? reasonText(t, ask.reason) : t("answers.noReason") })}</li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        </>
      ) : (
        <p className="col-span-2 text-xs text-muted-foreground">{t("answers.notAsked", { reason: reasonText(t, plan.reason) })}</p>
      )}
    </li>
  );
}
