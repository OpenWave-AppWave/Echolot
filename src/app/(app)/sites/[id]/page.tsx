import { and, eq, isNotNull } from "drizzle-orm";
import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { FigureRow } from "@/components/figure";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AnswerFigure, AnswerNotes, AnswerRows, answersAbout, AnswerWay, DomainType, estimateFor, WeakestQuestions } from "@/features/answers";
import { wrongStatements } from "@/features/answers/server";
import { AlertsAbove, levelsOf, Moves, movesOf, RoundLine, RoundPanel, SinceVisit } from "@/features/cycles";
import { EnquiriesRow } from "@/features/google";
import { AccessStage, ContentStages, judgeAgainAction, OutsideStages, stageOf } from "@/features/site-audit";
import { NextPanel, ScoreFigure, ScoreWorse, SiteConclusion, SiteResult, StartAudit } from "@/features/score-report";
import { googleAbout, GoogleFigure, PlaceRows } from "@/features/search";
import { NextPlanned, openDisagreements, ReportActions, SiteOverview, siteNames } from "@/features/sites";
import type { Fraction } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { runScore } from "@/platform/db/schema";
import { WhereFrom } from "@/platform/shell/calm";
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

type Answers = Awaited<ReturnType<typeof answersAbout>>;
type Google = Awaited<ReturnType<typeof googleAbout>>;
type Worse = { name: string; then: Fraction; now: Fraction; /** Held against the measurement before and not against point zero. */ isPrevious: boolean; reason: string };

/** A large figure that got worse: the two numbers that were compared, the likely reason and the task that should repair it. */
async function WorseLine({ worse: { name, then, now, isPrevious, reason }, task }: { worse: Worse; task?: string }) {
  const t = await getTranslations();
  return (
    <p className="text-sm" data-testid="figure-worse">
      {t("overview.worse", { name, thenHits: then.hits, thenOf: then.of, hits: now.hits, of: now.of })}
      {isPrevious && <> ({t("compared.previous")})</>} {reason}
      {task && <> <Link href={task} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("compared.toTask")}<span className="sr-only">: {name}</span></Link></>}
    </p>
  );
}

/** Once for the three figures: the day of each source and what they are held against. A figure that is held against something else is named. */
async function Freshness({ siteId, answers, google, isScoreHeld }: { siteId: string; answers: Answers; google: Google; isScoreHeld: boolean }) {
  const [t, format, runs] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(comparedRuns(siteId))]);
  const year = (at: Date, timeZone?: string) => format.dateTime(at, { year: "numeric", timeZone });
  const day = (at: Date, timeZone = answers.timeZone) => format.dateTime(at, { day: "numeric", month: "short", ...(year(at, timeZone) !== year(new Date(), timeZone) && { year: "numeric" }), timeZone });
  // The score is counted from the measurement of the answers, once it ended.
  const measured = runs?.newest ?? runs?.zero ?? (answers.at && answers.runId ? { id: answers.runId, at: answers.at } : null);
  const isScored = !!measured && (await withoutQueryValues(db.$count(runScore, and(eq(runScore.runId, measured.id), isNotNull(runScore.score))))) > 0;
  const none = t("audit.noData");
  const days = { answers: answers.at ? day(answers.at) : none, score: measured && isScored ? day(measured.at) : none };
  const against = runs && t("overview.against", { when: day(runs.zero.at) });
  const ofGoogle = (words: string) => `Google: ${words[0].toLowerCase()}${words.slice(1)}`;
  const isHeld = answers.isHeld || isScoreHeld;
  const first = google?.first ?? null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="freshness">
      {[
        google ? t("overview.fresh", { ...days, google: google.day ? day(new Date(`${google.day}T12:00:00Z`), "UTC") : none }) : t("overview.freshNoGoogle", days),
        answers.read && t("overview.readPart", answers.read),
        google?.paused,
        isHeld ? against : answers.isZero && t("overview.isZero"),
        google && first !== null && first === google.of && google.before && ofGoogle(google.before),
        google && first !== null && first < google.of && !isHeld && against && ofGoogle(against),
        google && first !== null && first > 0 && first < google.of && t("positions.headline.someFirst", { count: first }),
      ].filter(Boolean).join(" ")}
    </p>
  );
}

export default async function SiteOverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  const task = await nextOf(id);
  const stage = stageOf(search);
  const [t, round, levels, google] = await Promise.all([getTranslations(), roundNow(id), withoutQueryValues(levelsOf(id, roundDeps)), googleAbout(id)]);
  // While no phrase is followed the website as a source takes the place of Google.
  const large = google ? (["answers_recommended"] as const) : (["answers_recommended", "own_cited"] as const);
  const answers = await Promise.all(large.map((name) => answersAbout(id, name)));
  // Before anything is measured there is no figure, also not one of Google alone.
  const isMeasured = !!levels || !!answers[0].at;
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
        figures={isMeasured && (
          <>
            {/* On a phone the score with its unit is the widest number, and the name of the first figure the longest word. */}
            <FigureRow primary className="grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_fit-content(40%)] [overflow-wrap:anywhere] hyphens-auto @md/main:grid-cols-3">
              <AnswerFigure siteId={id} name="answers_recommended" />
              {google ? <GoogleFigure siteId={id} /> : <AnswerFigure siteId={id} name="own_cited" />}
              <ScoreFigure siteId={id} search={search} levels={levels} />
            </FigureRow>
            {answers.map(({ worse }, i) => worse && <WorseLine key={large[i]} worse={worse} task={taskOf(large[i])} />)}
            {google?.worse && <WorseLine worse={google.worse} task={taskOf("phrases_first_ten")} />}
            <ScoreWorse siteId={id} levels={levels} />
            <Freshness siteId={id} answers={{ ...answers[0], isHeld: answers.some(({ isHeld }) => isHeld) }} google={google} isScoreHeld={!!levels?.score.sinceZero} />
          </>
        )}
        panel={<div className="grid gap-8">{round && round.state !== "doing" ? <RoundPanel siteId={id} round={round} alerts={alerts} /> : <NextPanel siteId={id} planned={<NextPlanned id={id} />} round={round} alerts={alerts} moves={moves} road={round && <RoundLine siteId={id} round={round} />} />}<SinceVisit siteId={id} deps={roundDeps} /></div>}
        pictures={<><AnswerWay siteId={id} /><WeakestQuestions siteId={id} /></>}
        result={<SiteResult id={id} search={search} levels={levels} />}
        whereFrom={isMeasured && (
          <WhereFrom>
            <Table aria-label={t("overview.whereFrom")}>
              <TableHeader>
                <TableRow>
                  {(["figure", "now", "zero", "previous"] as const).map((key) => <TableHead key={key} scope="col">{t(`overview.table.${key}`)}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                <AnswerRows siteId={id} large={[...large]} taskOf={taskOf} />
                <PlaceRows siteId={id} isLarge={!!google} />
                <EnquiriesRow siteId={id} />
              </TableBody>
            </Table>
            <AnswerNotes siteId={id} />
          </WhereFrom>
        )}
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
