import { and, eq, gt, isNotNull, lte, ne } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { cache } from "react";
import { DeltaChip } from "@/components/delta-chip";
import { Figure } from "@/components/figure";
import { Gauge } from "@/components/gauge";
import { Panel } from "@/components/panel";
import type { Compared, FigureMoved } from "@/lib/comparison";
import { db, withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { siteChange } from "@/platform/db/schema";
import { Explain } from "@/platform/shell/explain";
import { FigureLink } from "@/platform/shell/figure-sheet";
import { MovedWord, spreadText } from "@/platform/shell/moved";
import { compare } from "../analysis/compare";
import { partsOf } from "../analysis/figures";
import { matrixOf, TABLE_ROWS } from "../analysis/matrix";
import { siteNow } from "../reports";
import { analysisNow, isRead } from "./now";

/** The figures of the first screen, each with the answers it is counted from. */
const SHOWN = [["answers_recommended", "buying"], ["answers_first", "buying"], ["own_cited", "searched"]] as const;
const ROWS = 12;

/** What was measured last. Null: nothing yet, or it still asks or reads, and half a measurement is no figure. */
async function measuredNow(siteId: string) {
  const data = await analysisNow(siteId);
  return data && !data.works && !data.measured.works ? data : null;
}
type Now = NonNullable<Awaited<ReturnType<typeof measuredNow>>>;
type T = Awaited<ReturnType<typeof getTranslations<never>>>;
/** How many of the answers were read, when it is not all of them: a figure counts only those. */
const partOf = ({ report: { chosen } }: Now, t: T) => (chosen && chosen.read - chosen.failed < chosen.valid ? t("analysis.overview.partly", { read: chosen.read - chosen.failed, all: chosen.valid }) : null);

/** The newest measurement against point zero and the one before it, with how often the website changed since point zero. Null: what the page shows has nothing before it. */
const comparedNow = cache(async (siteId: string) => {
  const [data, runs] = await Promise.all([measuredNow(siteId), withoutQueryValues(comparedRuns(siteId))]);
  // A trial that came later is held against nothing.
  if (!data || !runs?.newest || runs.newest.id !== data.measured.run.id) return null;
  const { zero, newest, previous } = runs;
  const [toZero, toPrevious, changes] = await withoutQueryValues(Promise.all([
    compare(siteId, zero.id, newest.id),
    previous && compare(siteId, previous.id, newest.id),
    db.$count(siteChange, and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field), ne(siteChange.field, "date"), gt(siteChange.at, zero.at), lte(siteChange.at, newest.at))),
  ]));
  return { runId: newest.id, zero: toZero, previous: toPrevious, changes };
});
const figureIn = (compared: Compared | null, name: string) => (compared?.state === "ok" ? compared.figures.find((one) => one.metric === name && one.basis === "searched") : undefined);

/** A figure against point zero and the measurement before, and when it got worse what may be the reason. `task`: what should repair it. */
function Against({ zero, previous, reason, task, t }: { zero?: FigureMoved; previous?: FigureMoved; reason: string; task?: string; t: T }) {
  if (!zero && !previous) return null;
  const isWorse = zero?.side === "worse" || previous?.side === "worse";
  return (
    <div data-testid="against">
      {zero && <MovedWord moved={zero} against="zero" />}
      {/* Against the measurement before, a difference that may be chance is only the older number. */}
      {previous && (previous.side === "better" || previous.side === "worse" ? <MovedWord moved={previous} against="previous" /> : previous.then.of > 0 && <span className="block">{previous.side === "same" && `${t("compared.same")}. `}{t("compared.before", previous.then)}</span>)}
      {isWorse && <span className="block">{reason} {task && <Link href={task} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("compared.toTask")}</Link>}</span>}
    </div>
  );
}

/** Three figures for a `FigureRow`: recommendations, first place and the own website as a source, of the answers with a web search. `taskOf`: the open task that should move a figure. */
export async function AnswerFigures({ siteId, taskOf }: { siteId: string; taskOf?: (metric: string) => string | undefined }) {
  const [t, format, data, compared] = await Promise.all([getTranslations(), getFormatter(), measuredNow(siteId), comparedNow(siteId)]);
  if (!data) return null;
  const { report: { answers, chosen }, figures } = data;
  const isCounted = isRead(data);
  const models = compared?.zero.state === "ok" ? [...new Set(compared.zero.models.map(({ platform }) => t(`answers.platform.${platform as "chatgpt"}`)))] : [];
  const reason = models.length ? t("compared.reasonModel", { platforms: format.list(models) }) : compared?.changes ? t("compared.reasonChange", { count: compared.changes }) : t("compared.reasonUnknown");
  return SHOWN.map(([name, basis]) => {
    const value = figures.find((one) => one.name === name)!.searched;
    const known = isCounted && value.state === "known" ? value.fraction : null;
    const said = known ? basis : answers.length && !isCounted ? (chosen?.failed ? "failed" : "unread") : value.state === "few" || value.state === "rank" ? value.state : "none";
    // Whether the website is cited shows without a reading.
    const part = known && name !== "own_cited" ? partOf(data, t) : null;
    return (
      <Figure
        key={name}
        size="lg"
        label={t(`metrics.${name}.name`)}
        value={known && t("analysis.fraction", known)}
        note={<><span className="block first-letter:uppercase">{[value.state === "rank" && said === "rank" && t("analysis.fraction", value.fraction), t(`analysis.overview.${said}`), part].filter(Boolean).join(", ")}</span>{known && compared && <Against zero={figureIn(compared.zero, name)} previous={figureIn(compared.previous, name)} reason={reason} task={taskOf?.(name)} t={t} />}{isCounted && <FigureLink metric={name} href={`/sites/${siteId}/ai?figure=${name}`} />}</>}
      />
    );
  });
}

/** Which measurement the figures of the answers are from, once for all of them, how much of it is missing and how it is compared. */
export async function AnswersMeasured({ siteId }: { siteId: string }) {
  const [t, format, site, data, compared] = await Promise.all([getTranslations(), getFormatter(), siteNow(siteId), measuredNow(siteId), comparedNow(siteId)]);
  if (!site || !data) return null;
  const { run, platforms } = data.measured;
  const missing = platforms.reduce((sum, one) => sum + (one.plan?.state === "not_asked" ? 0 : one.missing.length), 0);
  const zero = compared?.zero;
  const spread = zero?.state === "ok" ? spreadText(SHOWN.map(([name]) => figureIn(zero, name)?.noise ?? null)) : null;
  return (
    <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-xs text-muted-foreground" data-testid="answers-measured">
      <p>{t("analysis.overview.run", { run: t("answers.run", { kind: t(`runs.kinds.${run.kind}`), when: format.dateTime(run.createdAt, { dateStyle: "medium", timeZone: site.timeZone }) }) })} {missing > 0 && t("analysis.overview.missing", { count: missing })} {compared && <Link href={`/sites/${siteId}/runs/${compared.runId}`} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("report.cycle.title")}</Link>}</p>
      {zero && (zero.state === "ok" ? (
        <>
          {zero.pairs.shared < zero.pairs.of && <p>{t("compared.pairs", zero.pairs)}</p>}
          <Explain><p>{spread === null ? t("compared.noNoise") : t("compared.noise", { points: spread })}</p></Explain>
        </>
      ) : <p>{t(`compared.not.${zero.state}`)}</p>)}
    </div>
  );
}

/** The recommendations question by question, from the best; of many only the weakest. All of them add up to the first figure, so they stand only beside a known one. */
export async function QuestionBars({ siteId }: { siteId: string }) {
  const [t, site, data, compared] = await Promise.all([getTranslations(), siteNow(siteId), measuredNow(siteId), comparedNow(siteId)]);
  if (!site || !data || !isRead(data) || data.figures.find(({ name }) => name === "answers_recommended")?.searched.state !== "known") return null;
  const rows = [...Map.groupBy(partsOf("answers_recommended", data.report.answers, "searched"), ({ one }) => one.questionId).values()]
    .map((parts) => ({ one: parts[0].one, hits: parts.reduce((sum, { hits }) => sum + hits, 0), of: parts.length }))
    .sort((a, b) => b.hits / b.of - a.hits / a.of || a.one.position - b.one.position);
  /** Only a question that moved beyond chance has a mark; its numbers are in the report of the measurement. */
  const movedOf = (question: string) => (compared?.zero.state === "ok" ? compared.zero.questions.find((one) => one.question === question)?.figures.find(({ metric, basis }) => metric === "answers_recommended" && basis === "searched") : undefined);
  const chipOf = (question: string) => {
    const moved = movedOf(question);
    if (moved?.side !== "better" && moved?.side !== "worse") return null;
    return <DeltaChip direction={moved.side === "better" ? "up" : "down"} verdict={moved.side} text={t(`compared.${moved.side}`)} sentence={`${t("compared.said", { word: t(`compared.${moved.side}`), thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of })} ${t("compared.zero")}`} />;
  };
  const here = `/sites/${siteId}/ai`;
  // The table there has pages: the address names the one with the row.
  const table = matrixOf(data, ["buying"]).rows;
  const pageOf = (id: string) => Math.floor(table.findIndex((row) => row.id === id) / TABLE_ROWS) + 1;
  const rowOf = ({ questionId, platform }: (typeof rows)[number]["one"]) => `${here}${pageOf(questionId) > 1 ? `?page=${pageOf(questionId)}` : ""}#read-${questionId}-${platform}`;
  return (
    <Panel variant="plain" title={t("analysis.overview.title")} description={[t("analysis.overview.recommend"), rows.length > ROWS && t("analysis.overview.weakest", { count: ROWS }), partOf(data, t)].filter(Boolean).join(", ")} data-testid="question-bars">
      <ul className="grid gap-3">
        {rows.slice(-ROWS).map(({ one, hits, of }) => (
          <li key={one.questionId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 text-sm">
            {/* The row of this question in the table, where each assistant opens its answers. */}
            <Link href={rowOf(one)} lang={site.language ?? "und"} className="py-0.5 underline underline-offset-4 [overflow-wrap:anywhere]">{one.question}</Link>
            <span className="flex items-center gap-2 tabular-nums">{chipOf(one.question)}{t("analysis.fraction", { hits, of })}</span>
            <Gauge value={hits} of={of} className="col-span-2" />
          </li>
        ))}
      </ul>
      {rows.length > ROWS && <Link href={`${here}#questions-table`} className="mt-3 inline-flex min-h-6 items-center text-sm underline underline-offset-4">{t("analysis.overview.all", { count: rows.length })}</Link>}
    </Panel>
  );
}
