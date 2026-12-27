import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { FigureRow } from "@/components/figure";
import { AnswerFigures, AnswersMeasured, DomainType, estimateFor, QuestionBars } from "@/features/answers";
import { wrongStatements } from "@/features/answers/server";
import { AlertsAbove, levelsOf, Moves, movesOf, RoundPanel, RoundRoad, SinceVisit } from "@/features/cycles";
import { EnquiriesFigure } from "@/features/google";
import { AccessStage, ContentStages, judgeAgainAction, OutsideStages, stageOf } from "@/features/site-audit";
import { NextPanel, SiteConclusion, SiteResult, StartAudit } from "@/features/score-report";
import { GoogleFigure, MapsFigure } from "@/features/search";
import { NextPlanned, openDisagreements, ReportActions, SiteOverview, siteNames } from "@/features/sites";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Header } from "./header";
import { nextOf, roundNow } from "./next";
import { roundDeps } from "./round-deps";
import { SitePage } from "./site-page";

// The title template of the site layout counts for the pages below it, not for this one.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const [{ id }, t] = await Promise.all([params, getTranslations(), requireMember()]);
  const name = (await withoutQueryValues(siteNames())).find((one) => one.id === id)?.name;
  // No name: there is no such site, and the layout says so in the title.
  return name ? { title: `${t("site.tabs.overview")}, ${name}` } : {};
}

export default async function SiteOverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const task = await nextOf(id);
  const stage = stageOf(search);
  const [round, levels] = await Promise.all([roundNow(id), withoutQueryValues(levelsOf(id, roundDeps))]);
  const taskOf = (metric: string) => {
    const found = round?.tasks.find(({ closed, move }) => !closed && move?.metric === metric);
    return found && `/sites/${id}/tasks/${found.id}`;
  };
  // Before the first round has opened the tasks of the queue name their figures too.
  const single = !round && task && typeof task === "object" && "id" in task ? { id: task.id, move: await withoutQueryValues(movesOf(id, task.id, roundDeps)) } : null;
  const moves = (taskId: string, isShort: boolean) => <Moves siteId={id} move={round ? round.tasks.find((one) => one.id === taskId)?.move : single?.id === taskId ? single.move : null} isShort={isShort} />;
  const alerts = <AlertsAbove siteId={id} deps={roundDeps} />;
  return (
    <>
      <Header id={id} title="site.tabs.overview" actions={<ReportActions id={id} />} />
      <SiteOverview
        id={id}
        task={task}
        estimate={estimateFor}
        start={<StartAudit siteId={id} estimate={estimateFor({ siteId: id, kind: "point_zero" })} />}
        conclusion={<SiteConclusion siteId={id} />}
        figures={
          <>
            {/* Three to six of them share the row. */}
            <FigureRow className="@3xl/main:auto-cols-fr @3xl/main:grid-flow-col @3xl/main:grid-cols-none @3xl/main:grid-rows-[repeat(3,auto)]">
              <AnswerFigures siteId={id} taskOf={taskOf} />
              <GoogleFigure siteId={id} />
              <MapsFigure siteId={id} />
              <EnquiriesFigure siteId={id} />
            </FigureRow>
            <AnswersMeasured siteId={id} />
          </>
        }
        result={<><QuestionBars siteId={id} /><SiteResult id={id} search={search} levels={levels} /></>}
        panel={<div className="grid gap-8">{round && round.state !== "doing" ? <RoundPanel siteId={id} round={round} alerts={alerts} /> : <NextPanel siteId={id} planned={<NextPlanned id={id} />} round={round} alerts={alerts} moves={moves} road={round && <RoundRoad siteId={id} round={round} />} />}<SinceVisit siteId={id} deps={roundDeps} /></div>}
        evidence={
          <>
            <OutsideStages id={id} stage={stage} search={search} typeControl={(host, type) => <DomainType siteId={id} host={host} type={type} corrected={judgeAgainAction} />} />
            {stage === 3 && <AccessStage id={id} disagreements={await withoutQueryValues(openDisagreements(id))} search={search} />}
            <ContentStages id={id} stage={stage} joined={{ wrongStatements, openDisagreements }} search={search} />
          </>
        }
      />
      <SitePage id={id} search={search} here={`/sites/${id}`} />
    </>
  );
}
