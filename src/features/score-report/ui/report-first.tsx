import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { StageProfile } from "@/components/stage-profile";
import { AnswerFunnel, isRead, isTooFew } from "@/features/answers";
import type { Analysis } from "@/features/answers/server";
import type { Compared } from "@/lib/comparison";
import { asUnit, Change, Conclusion } from "@/platform/shell/calm";
import type { StagePoints } from "../rubric";
import { heldOf, heldText, saidText } from "./conclusion";
import type { Format, T } from "./guide-text";
import { buyingOf } from "./site-conclusion";
import { stepOf, stopOf } from "./site-result";

/** What the report says first: one sentence, three figures, the way from an answer to a recommendation and the five stages, all of this run. Each stands below with everything behind it. */
export function FirstPage({ data, scored, compared, against, t, format }: { data: Analysis | null; scored: { score: number | null; stages: StagePoints[] } | null; compared?: Compared; /** The day of point zero, for a measurement after it. */ against?: string | null; t: T; format: Format }) {
  const read = data && isRead(data) ? data : null;
  /** What was counted. Null: nothing was, or it is too few answers to say so. */
  const knownOf = (name: "answers_recommended" | "own_cited") => {
    const value = data?.figures.find((one) => one.name === name)?.searched;
    return data && value?.state === "known" && value.fraction.of && (read || name === "own_cited") && !isTooFew(data, name) ? value.fraction : null;
  };
  const figure = (name: "answers_recommended" | "own_cited") => {
    const known = knownOf(name);
    const moved = known && compared?.state === "ok" ? compared.figures.find((one) => one.metric === name && one.basis === "searched") : undefined;
    return (
      <Figure
        size="lg"
        label={t(`metrics.${name}.name`)}
        value={known ? t.rich("overview.large.of", { ...known, unit: asUnit }) : null}
        note={!known ? <span className="block first-letter:uppercase">{t(!data?.report.answers.length ? "audit.noData" : name === "own_cited" || read ? "analysis.overview.few" : "analysis.overview.unread")}</span> : compared && <Change side={compared.state === "ok" ? (moved?.side ?? null) : compared.state} said={moved?.side ? `${t("compared.said", { word: t(`compared.${moved.side}`), thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of })} ${t("compared.zero")}` : undefined} />}
      />
    );
  };
  return (
    <div className="grid gap-10 print:gap-6" data-testid="report-first">
      <div className="grid gap-5">
        <Conclusion>{saidText({ phase: null, buying: data ? buyingOf(data) : { state: "unread" } }, t)}</Conclusion>
        <FigureRow primary className="grid-cols-2 @md/main:grid-cols-3">
          {figure("answers_recommended")}
          {figure("own_cited")}
          <Figure size="lg" label={t("metrics.site_score.name")} value={scored && scored.score !== null ? t.rich("overview.large.outOf", { score: scored.score, unit: asUnit }) : null} note={scored?.score == null && t("overview.notAllChecked")} />
        </FigureRow>
        {compared?.state === "ok" && against && <p className="text-xs text-muted-foreground">{t("overview.against", { when: against })}</p>}
      </div>
      {read && <AnswerFunnel figures={read.figures} answers={read.report.answers} />}
      {scored && (
        <Panel variant="plain" title={t("score.stages")} description={heldText(heldOf(scored.stages), t)}>
          <StageProfile label={t("score.stages")} steps={scored.stages.map((one) => stepOf(one, false, t, format, true))} stopsAt={stopOf(scored.stages)} />
        </Panel>
      )}
    </div>
  );
}
