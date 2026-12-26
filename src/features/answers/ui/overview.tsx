import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Figure } from "@/components/figure";
import { Gauge } from "@/components/gauge";
import { Panel } from "@/components/panel";
import { FigureLink } from "@/platform/shell/figure-sheet";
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

/** Three figures for a `FigureRow`: recommendations, first place and the own website as a source, of the answers with a web search. */
export async function AnswerFigures({ siteId }: { siteId: string }) {
  const [t, data] = await Promise.all([getTranslations(), measuredNow(siteId)]);
  if (!data) return null;
  const { report: { answers, chosen }, figures } = data;
  const isCounted = isRead(data);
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
        note={<><span className="block first-letter:uppercase">{[value.state === "rank" && said === "rank" && t("analysis.fraction", value.fraction), t(`analysis.overview.${said}`), part].filter(Boolean).join(", ")}</span>{isCounted && <FigureLink metric={name} href={`/sites/${siteId}/ai?figure=${name}`} />}</>}
      />
    );
  });
}

/** Which measurement the figures of the answers are from, once for all of them, and how much of it is missing. */
export async function AnswersMeasured({ siteId }: { siteId: string }) {
  const [t, format, site, data] = await Promise.all([getTranslations(), getFormatter(), siteNow(siteId), measuredNow(siteId)]);
  if (!site || !data) return null;
  const { run, platforms } = data.measured;
  const missing = platforms.reduce((sum, one) => sum + (one.plan?.state === "not_asked" ? 0 : one.missing.length), 0);
  return <p className="text-xs text-muted-foreground" data-testid="answers-measured">{t("analysis.overview.run", { run: t("answers.run", { kind: t(`runs.kinds.${run.kind}`), when: format.dateTime(run.createdAt, { dateStyle: "medium", timeZone: site.timeZone }) }) })} {missing > 0 && t("analysis.overview.missing", { count: missing })}</p>;
}

/** The recommendations question by question, from the best; of many only the weakest. All of them add up to the first figure, so they stand only beside a known one. */
export async function QuestionBars({ siteId }: { siteId: string }) {
  const [t, site, data] = await Promise.all([getTranslations(), siteNow(siteId), measuredNow(siteId)]);
  if (!site || !data || !isRead(data) || data.figures.find(({ name }) => name === "answers_recommended")?.searched.state !== "known") return null;
  const rows = [...Map.groupBy(partsOf("answers_recommended", data.report.answers, "searched"), ({ one }) => one.questionId).values()]
    .map((parts) => ({ one: parts[0].one, hits: parts.reduce((sum, { hits }) => sum + hits, 0), of: parts.length }))
    .sort((a, b) => b.hits / b.of - a.hits / a.of || a.one.position - b.one.position);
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
            <span className="tabular-nums">{t("analysis.fraction", { hits, of })}</span>
            <Gauge value={hits} of={of} className="col-span-2" />
          </li>
        ))}
      </ul>
      {rows.length > ROWS && <Link href={`${here}#questions-table`} className="mt-3 inline-flex min-h-6 items-center text-sm underline underline-offset-4">{t("analysis.overview.all", { count: rows.length })}</Link>}
    </Panel>
  );
}
