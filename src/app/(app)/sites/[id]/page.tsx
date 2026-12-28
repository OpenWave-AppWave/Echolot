import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { FigureRow } from "@/components/figure";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AnswerFigure, AnswerNotes, AnswerRows, answersAbout, AnswerWay, DomainType, WeakestQuestions } from "@/features/answers";
import { wrongStatements } from "@/features/answers/server";
import { AlertsAbove, AlertStep, levelsOf, Moves, movesOf, RoundLine, RoundPanel, SinceVisit } from "@/features/cycles";
import { EnquiriesRow } from "@/features/google";
import { AccessStage, ContentStages, judgeAgainAction, OutsideStages, stageOf } from "@/features/site-audit";
import { NextPanel, scoredAt, ScoreFigure, ScoreWorse, SiteConclusion, SiteResult, StartAudit } from "@/features/score-report";
import { googleAbout, GoogleFigure, mapsWorse, PlaceRows } from "@/features/search";
import { NextPlanned, openDisagreements, ReportActions, SiteOverview, siteNames } from "@/features/sites";
import type { Fraction } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { WhereFrom } from "@/platform/shell/calm";
import { estimateFor } from "./estimate";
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
/** Worse is said of each of them on the first view, whether its number is large or not. */
const OF_ANSWERS = ["answers_recommended", "answers_first", "own_cited"] as const;
type Google = Awaited<ReturnType<typeof googleAbout>>;
type Worse = { name: string; then: Fraction; now: Fraction; /** Held against the measurement before and not against point zero. */ isPrevious: boolean; reason: string };

/** A figure that got worse, also one that is not large: the two numbers that were compared, the likely reason and the task that should repair it. */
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

/** Once for the three figures: the day of each source, together when it is one day, and what they are held against. */
async function Freshness({ answers, isHeld, google, score, zero }: { answers: Pick<Answers, "timeZone" | "at" | "works" | "isZero">; /** An answer or the score has a word against point zero. */ isHeld: boolean; google: Google; /** When the score that is shown was measured. */ score: Date | null; zero: Date | null }) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  const year = (at: Date, timeZone?: string) => format.dateTime(at, { year: "numeric", timeZone });
  const day = (at: Date, timeZone = answers.timeZone) => format.dateTime(at, { day: "numeric", month: "short", ...(year(at, timeZone) !== year(new Date(), timeZone) && { year: "numeric" }), timeZone });
  const none = t("audit.noData");
  const sources = [
    { name: "answers", day: answers.at && day(answers.at), otherwise: answers.works ? t(`overview.${answers.works}`) : none },
    ...(google ? [{ name: "google", day: google.day && day(new Date(`${google.day}T12:00:00Z`), "UTC"), otherwise: none } as const] : []),
    { name: "score", day: score && day(score), otherwise: none },
  ] as const;
  const [first] = sources;
  const isOneDay = !!first.day && sources.every((one) => one.day === first.day);
  const said = [...Map.groupBy(sources, (one) => one.day ?? one.otherwise)].map(([when, all]) => {
    const names = format.list(all.map(({ name }) => t(`overview.sources.${name}`)));
    return `${names[0].toLocaleUpperCase()}${names.slice(1)}: ${when}.`;
  });
  const when = zero ? day(zero) : "";
  // How many phrases are held against first readings of their own; with some of them no sentence may speak of point zero alone.
  const own = google?.first ?? null;
  const isOwn = own !== null && own > 0;
  const ofGoogle = own !== null && t(!own ? "overview.google" : own === google!.of ? "overview.googleFirst" : "overview.googlePart", { when });
  return (
    <p className="text-xs text-muted-foreground" data-testid="freshness">
      {[
        ...(isOneDay ? [isHeld && !isOwn ? t("overview.dataAgainst", { when: first.day!, zero: when }) : t("overview.data", { when: first.day! })] : said),
        google?.paused,
        isHeld ? (isOwn ? t(own === google!.of ? "overview.againstFirst" : "overview.againstPart", { when }) : !isOneDay && t("overview.against", { when })) : [answers.isZero && t("overview.isZero"), ofGoogle].filter(Boolean).join(" "),
      ].filter(Boolean).join(" ")}
    </p>
  );
}

export default async function SiteOverviewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireMember();
  const [{ id }, search] = await Promise.all([params, searchParams]);
  // The answers do not wait for a correction to be counted in: only the score and the tasks rest on that.
  const [task, answers] = await Promise.all([nextOf(id), Promise.all(OF_ANSWERS.map((name) => answersAbout(id, name)))]);
  const stage = stageOf(search);
  const [t, round, levels, google, maps, score, runs] = await Promise.all([getTranslations(), roundNow(id), withoutQueryValues(levelsOf(id, roundDeps)), googleAbout(id), mapsWorse(id), scoredAt(id), withoutQueryValues(comparedRuns(id))]);
  // While no phrase is followed the website as a source takes the place of Google.
  const large: string[] = google ? ["answers_recommended"] : ["answers_recommended", "own_cited"];
  const hasPrevious = !!runs?.previous;
  // Before anything is measured there is no figure, also not one of Google alone.
  const isMeasured = !!levels || !!answers[0].at;
  // Before the first round has opened the tasks of the queue name their figures too.
  const single = !round && task && typeof task === "object" && "id" in task ? { id: task.id, move: await withoutQueryValues(movesOf(id, task.id, roundDeps)) } : null;
  const taskOf = (metric: string) => {
    const found = round ? round.tasks.find(({ closed, move }) => !closed && move?.metric === metric)?.id : single?.move?.metric === metric && single.id;
    return found ? `/sites/${id}/tasks/${found}` : undefined;
  };
  const moves = (taskId: string, isShort: boolean) => <Moves siteId={id} move={round ? round.tasks.find((one) => one.id === taskId)?.move : single?.id === taskId ? single.move : null} isShort={isShort} />;
  const alerts = <AlertsAbove siteId={id} deps={roundDeps} />;
  return (
    <>
      <Header id={id} title="site.tabs.overview" actions={<ReportActions id={id} />} />
      <SiteOverview
        id={id}
        task={task}
        estimate={estimateFor}
        start={<StartAudit siteId={id} estimate={estimateFor({ siteId: id, kind: "point_zero", again: "" })} />}
        conclusion={<SiteConclusion siteId={id} />}
        figures={isMeasured && (
          <>
            {/* On a phone no column is narrower than its longest word, so that none breaks; the narrowest ones have no room for three. */}
            <FigureRow primary className="grid-cols-2 @min-[22rem]/main:grid-cols-[repeat(3,minmax(min-content,1fr))] @md/main:grid-cols-3">
              <AnswerFigure siteId={id} name="answers_recommended" />
              {google ? <GoogleFigure siteId={id} /> : <AnswerFigure siteId={id} name="own_cited" />}
              <ScoreFigure siteId={id} search={search} levels={levels} />
            </FigureRow>
            {answers.map(({ worse }, i) => worse && <WorseLine key={OF_ANSWERS[i]} worse={worse} task={taskOf(OF_ANSWERS[i])} />)}
            {google?.worse && <WorseLine worse={google.worse} task={taskOf("phrases_first_ten")} />}
            {maps && <WorseLine worse={maps} task={taskOf("maps_first_three")} />}
            {google?.fell && <p className="text-sm" data-testid="google-fell">{t("overview.fell", google.fell)} <Link href={`/sites/${id}/google`} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("overview.toPhrases")}</Link></p>}
            <ScoreWorse siteId={id} levels={levels} />
            <Freshness answers={answers[0]} isHeld={answers.some(({ isHeld }, i) => isHeld && large.includes(OF_ANSWERS[i])) || (!!score && !!levels?.score.sinceZero)} google={google} score={score} zero={runs?.zero.at ?? null} />
          </>
        )}
        panel={<div className="grid gap-8">{round && round.state !== "doing" ? <RoundPanel siteId={id} round={round} alerts={alerts} /> : <NextPanel siteId={id} planned={<NextPlanned id={id} />} round={round} alerts={alerts} moves={moves} road={round && <RoundLine siteId={id} round={round} />} instead={(calm) => <AlertStep siteId={id} deps={roundDeps} otherwise={calm} />} />}<SinceVisit siteId={id} deps={roundDeps} /></div>}
        way={<AnswerWay siteId={id} />}
        questions={<WeakestQuestions siteId={id} />}
        result={<SiteResult id={id} search={search} levels={levels} />}
        whereFrom={isMeasured && (
          <WhereFrom>
            <Table role="table" aria-label={t("overview.whereFrom")} className="block @xl:table">
              <TableHeader role="rowgroup" className="hidden @xl:table-header-group">
                <TableRow role="row">
                  {(["figure", "now", "zero", ...(hasPrevious ? (["previous"] as const) : [])] as const).map((key) => <TableHead key={key} role="columnheader" scope="col">{t(`overview.table.${key}`)}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody role="rowgroup" className="block @xl:table-row-group">
                <AnswerRows siteId={id} large={large} taskOf={taskOf} hasPrevious={hasPrevious} />
                <PlaceRows siteId={id} isLarge={!!google} hasPrevious={hasPrevious} />
                <EnquiriesRow siteId={id} hasPrevious={hasPrevious} />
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
