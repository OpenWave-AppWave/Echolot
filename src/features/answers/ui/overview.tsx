import { and, eq, gt, isNotNull, lte, ne } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { cache } from "react";
import { cn } from "cn";
import { Figure } from "@/components/figure";
import { Panel } from "@/components/panel";
import type { Compared, FigureMoved } from "@/lib/comparison";
import { db, withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { siteChange } from "@/platform/db/schema";
import { asUnit, Change, NumberLink, NumberRow, ShareBar, toneOf } from "@/platform/shell/calm";
import { MovedWord, spreadText } from "@/platform/shell/moved";
import { compare } from "../analysis/compare";
import { partsOf, RANK_NEEDS } from "../analysis/figures";
import { matrixOf, TABLE_ROWS } from "../analysis/matrix";
import { siteNow } from "../reports";
import { AnswerFunnel, isTooFew, UnreadFunnel } from "./answer-funnel";
import { analysisNow, isRead } from "./now";

/** The figures of the overview, each with the answers it is counted from. */
const SHOWN = [["answers_recommended", "buying"], ["answers_first", "buying"], ["own_cited", "searched"]] as const;
type Shown = (typeof SHOWN)[number][0];
const WEAKEST = 5;
const link = "inline-flex min-h-6 items-center underline underline-offset-4";

/** What was measured last. Null: nothing yet, or it still asks or reads, and half a measurement is no figure. */
const measuredNow = async (siteId: string) => {
  const data = await analysisNow(siteId);
  return data && !data.works && !data.measured.works ? data : null;
};
type Now = NonNullable<Awaited<ReturnType<typeof measuredNow>>>;
type T = Awaited<ReturnType<typeof getTranslations<never>>>;
/** How many of the answers were read. Null: all of them. A figure counts only those. */
const readOf = ({ report: { chosen } }: Now) => (chosen && chosen.read - chosen.failed < chosen.valid ? { read: chosen.read - chosen.failed, all: chosen.valid } : null);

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
type Beside = NonNullable<Awaited<ReturnType<typeof comparedNow>>>;
const figureIn = (compared: Compared | null, name: string) => (compared?.state === "ok" ? compared.figures.find((one) => one.metric === name && one.basis === "searched") : undefined);

const isWorse = (moved?: FigureMoved) => moved?.side === "worse";
/** What may be the reason that a figure got worse: another model answers, the website changed, or nobody knows. */
async function reasonOf({ zero, changes }: Beside) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const models = zero.state === "ok" ? [...new Set(zero.models.map(({ platform }) => t(`answers.platform.${platform as "chatgpt"}`)))] : [];
  return models.length ? t("compared.reasonModel", { platforms: format.list(models) }) : changes ? t("compared.reasonChange", { count: changes }) : t("compared.reasonUnknown");
}
/** The value of a figure, or in a few words why there is none. */
function valueOf({ report: { answers, chosen }, figures }: Now, name: Shown, t: T) {
  const value = figures.find((one) => one.name === name)!.searched;
  const isCounted = !!chosen && chosen.read > chosen.failed;
  if (isCounted && value.state === "known") return { isCounted, value, known: value.fraction, why: null };
  const why = answers.length && !isCounted ? (chosen?.failed ? "failed" : "unread") : value.state === "few" || value.state === "rank" ? value.state : "none";
  return { isCounted, value, known: null, why: t(`analysis.overview.${why}`) };
}
const sheetOf = (siteId: string, name: Shown) => `/sites/${siteId}/ai?figure=${name}`;
const DASH = <span className="text-muted-foreground">—</span>;

/** One large figure of the answers with a web search, with one word against point zero. Nothing while a measurement works. */
export async function AnswerFigure({ siteId, name }: { siteId: string; name: Shown }) {
  const [t, data, compared] = await Promise.all([getTranslations(), measuredNow(siteId), comparedNow(siteId)]);
  if (!data) return null;
  const value = valueOf(data, name, t);
  // As in the conclusion above it: none out of one question or one assistant is no figure. Its sheet and the table still count it.
  const { known, why } = isTooFew(data, name) ? { known: null, why: t("analysis.overview.few") } : value;
  const { isCounted } = value;
  const moved = figureIn(compared?.zero ?? null, name);
  const label = t(`metrics.${name}.name`);
  const words = { label, metric: name, href: sheetOf(siteId, name) };
  return (
    <Figure
      size="lg"
      label={label}
      value={known ? <NumberLink {...words} value={t("analysis.fraction", known)}>{t.rich("overview.large.of", { ...known, unit: asUnit })}</NumberLink> : isCounted ? <NumberLink {...words} value={t("audit.noData")}>{DASH}</NumberLink> : null}
      note={why ? <span className="block first-letter:uppercase">{why}</span> : compared && <Change side={compared.zero.state === "ok" ? (moved?.side ?? null) : compared.zero.state} said={moved && `${t("compared.said", { word: moved.side ? t(`compared.${moved.side}`) : "", thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of })} ${t("compared.zero")}`} />}
    />
  );
}

/** What the overview says once about the answers. `at` null: no answer came, or it still works, and `works` says at what. `isZero`: it is point zero, and nothing is before it. `isHeld`: this figure has a word against point zero. `worse`: what was compared and got worse, and what may be the reason. */
export async function answersAbout(siteId: string, name: Shown) {
  const [t, site, all, data, compared] = await Promise.all([getTranslations(), siteNow(siteId), analysisNow(siteId), measuredNow(siteId), comparedNow(siteId)]);
  // What is too few answers above has no word of change either; the table shows both numbers.
  const known = data && !isTooFew(data, name) && valueOf(data, name, t).known;
  const [zero, previous] = [figureIn(compared?.zero ?? null, name), figureIn(compared?.previous ?? null, name)];
  const worse = known ? [zero, previous].find(isWorse) : undefined;
  return {
    timeZone: site?.timeZone,
    works: !all || data ? null : all.measured.works ? ("asking" as const) : ("reading" as const),
    at: data?.report.answers.length ? data.measured.run.createdAt : null,
    isZero: data?.measured.run.kind === "point_zero" && !compared,
    isHeld: !!known && !!zero?.side,
    worse: worse && compared ? { name: t(`metrics.${name}.name`), then: worse.then, now: worse.now, isPrevious: worse !== zero, reason: await reasonOf(compared) } : null,
  };
}

/** Every figure of the answers for the table that explains the numbers, against point zero and the measurement before. `large`: the one that stands above as a large number, where its link is. `taskOf`: the open task that should move a figure. `hasPrevious`: a measurement stands between point zero and this one. */
export async function AnswerRows({ siteId, large, taskOf, hasPrevious }: { siteId: string; large: string[]; taskOf?: (metric: string) => string | undefined; hasPrevious: boolean }) {
  const [t, data, compared] = await Promise.all([getTranslations(), measuredNow(siteId), comparedNow(siteId)]);
  if (!data) return null;
  const reason = compared && (await reasonOf(compared));
  const part = readOf(data);
  return SHOWN.map(([name, basis]) => {
    const { known, value, why, isCounted } = valueOf(data, name, t);
    const label = t(`metrics.${name}.name`);
    const said = known ? t("analysis.fraction", known) : t("audit.noData");
    const [zero, previous] = known ? [figureIn(compared?.zero ?? null, name), figureIn(compared?.previous ?? null, name)] : [];
    const isRank = isCounted && value.state === "rank";
    const notes = [
      // The line under it says more.
      !isRank && (why ?? t(`analysis.overview.${basis}`)),
      // Whether the website is cited shows without a reading.
      known && part && name !== "own_cited" && t("analysis.overview.partly", part),
    ].filter(Boolean).join(", ");
    const task = taskOf?.(name);
    /** Null: there is nothing it could be held against. */
    const wordOf = (against: "zero" | "previous", moved?: FigureMoved) => {
      const other = compared?.[against];
      if (!other) return null;
      return other.state !== "ok" ? t("overview.notCompared") : moved?.then.of && moved.now.of ? <MovedWord moved={moved} against={against} isUnder /> : t("audit.noData");
    };
    return (
      <NumberRow
        key={name}
        id={`row-${name}`}
        label={label}
        notes={
          <>
            <span className="block text-xs text-muted-foreground first-letter:uppercase">{notes}</span>
            {isRank && <span className="block text-xs text-muted-foreground">{t("analysis.rankBasis", { hits: value.fraction.hits, of: value.fraction.of, cited: value.cited, platforms: value.platforms })} {t("analysis.value.rank", RANK_NEEDS)}</span>}
            {(isWorse(zero) || isWorse(previous)) && <span className="block text-xs text-muted-foreground">{reason} {task && <Link href={task} className={link}>{t("compared.toTask")}</Link>}</span>}
          </>
        }
        now={isCounted && !large.includes(name) ? <NumberLink metric={name} href={sheetOf(siteId, name)} label={label} value={said} /> : said}
        zero={!compared && data.measured.run.kind === "point_zero" ? said : wordOf("zero", zero)}
        previous={wordOf("previous", previous)}
        hasPrevious={hasPrevious}
      />
    );
  });
}

/** Under that table: which measurement the answers are from, how much of it is missing, how it is compared and what the colours say. */
export async function AnswerNotes({ siteId }: { siteId: string }) {
  const [t, format, site, data, compared] = await Promise.all([getTranslations(), getFormatter(), siteNow(siteId), measuredNow(siteId), comparedNow(siteId)]);
  if (!site || !data) return null;
  const { run, platforms } = data.measured;
  const missing = platforms.reduce((sum, one) => sum + (one.plan?.state === "not_asked" ? 0 : one.missing.length), 0);
  const zero = compared?.zero;
  const moved = zero?.state === "ok" ? SHOWN.flatMap(([name]) => (valueOf(data, name, t).known ? [figureIn(zero, name)] : [])) : [];
  const spread = spreadText(moved.map((one) => one?.noise ?? null));
  return (
    <>
      <p data-testid="answers-measured">{t("analysis.overview.run", { run: t("answers.run", { kind: t(`runs.kinds.${run.kind}`), when: format.dateTime(run.createdAt, { dateStyle: "medium", timeZone: site.timeZone }) }) })} {missing > 0 && t("analysis.overview.missing", { count: missing })} {compared && <Link href={`/sites/${siteId}/runs/${compared.runId}`} className={link}>{t("report.cycle.title")}</Link>}</p>
      {zero && zero.state !== "ok" && <p>{t(`compared.not.${zero.state}`)}</p>}
      {zero?.state === "ok" && zero.pairs.shared < zero.pairs.of && <p>{t("compared.pairs", zero.pairs)}</p>}
      {moved.length > 0 && <p>{spread === null ? t("compared.noNoise") : t("compared.noise", { points: spread })}</p>}
      {spread !== null && moved.some((one) => !one?.side) && <p>{t("overview.noWord")}</p>}
      {isRead(data) && <><p>{t("overview.funnel.colour")}</p><p>{t("overview.barColour")}</p></>}
    </>
  );
}

/** The way from an answer to a recommendation, of the last whole measurement, or that it waits for somebody to read the answers. */
export async function AnswerWay({ siteId }: { siteId: string }) {
  const data = await measuredNow(siteId);
  if (!data?.report.answers.length) return null;
  return isRead(data) ? <AnswerFunnel figures={data.figures} answers={data.report.answers} /> : <UnreadFunnel />;
}

/** The questions at which fewer than half of the answers recommend the firm, from the weakest. How each of them moved is in the report of the measurement. All questions add up to the figure of recommendations, so they stand only beside a known one. */
export async function WeakestQuestions({ siteId }: { siteId: string }) {
  const [t, site, data] = await Promise.all([getTranslations(), siteNow(siteId), measuredNow(siteId)]);
  if (!site || !data || isTooFew(data, "answers_recommended") || !valueOf(data, "answers_recommended", t).known) return null;
  const weak = [...Map.groupBy(partsOf("answers_recommended", data.report.answers, "searched"), ({ one }) => one.questionId).values()]
    .map((parts) => ({ one: parts[0].one, hits: parts.reduce((sum, { hits }) => sum + hits, 0), of: parts.length, isBroad: new Set(parts.map(({ one }) => one.platform)).size > 1 }))
    .filter(({ hits, of }) => hits * 2 < of)
    .sort((a, b) => a.hits / a.of - b.hits / b.of || a.one.position - b.one.position);
  const here = `/sites/${siteId}/ai`;
  // The table there has pages: the address names the one with the row.
  const table = matrixOf(data, ["buying"]).rows;
  const pageOf = (id: string) => Math.floor(table.findIndex((row) => row.id === id) / TABLE_ROWS) + 1;
  const rowOf = ({ questionId, platform }: (typeof weak)[number]["one"]) => `${here}${pageOf(questionId) > 1 ? `?page=${pageOf(questionId)}` : ""}#read-${questionId}-${platform}`;
  return (
    <Panel variant="plain" title={t("overview.weakest")} action={<Link href={`${here}#questions-table`} className={cn(link, "text-sm")}>{t("overview.allQuestions", { count: table.length })}</Link>} data-testid="question-bars">
      {weak.length ? (
        <ul className="grid gap-x-8 gap-y-3 @3xl/main:grid-cols-2">
          {weak.slice(0, WEAKEST).map(({ one, hits, of, isBroad }) => (
            <li key={one.questionId} className="grid grid-cols-[minmax(0,1fr)_auto] content-start items-baseline gap-x-4 gap-y-1.5 text-sm">
              {/* The row of this question in the table, where each assistant opens its answers. */}
              <Link href={rowOf(one)} title={one.question} lang={site.language ?? "und"} className="min-h-6 underline-offset-4 [overflow-wrap:anywhere] hover:underline focus-visible:underline"><span className="line-clamp-2 @xl/main:line-clamp-1">{one.question}</span></Link>
              <span className="tabular-nums">{t("analysis.fraction", { hits, of })}</span>
              <div className="col-span-2"><ShareBar value={hits} of={of} tone={toneOf(hits, of, isBroad)} /></div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">{t("overview.noWeak")}</p>
      )}
    </Panel>
  );
}
