import Link from "next/link";
import { cn } from "cn";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Facts } from "@/components/facts";
import { Figure, FigureRow } from "@/components/figure";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CLOSED, taskNames } from "@/features/score-report";
import { type Compared, type Level, LEVELS, type RoundDeps, type RoundView, type Verdict, type Watched } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import type { RivalChange } from "@/platform/db/rivals";
import { Conclusion, WhereFrom } from "@/platform/shell/calm";
import { Closed } from "@/platform/shell/explain";
import { MovedWord, spreadText } from "@/platform/shell/moved";
import { levelsOf } from "../levels";
import { isWorse, possibleReasons } from "../rivals";
import { historyOf, roundOf } from "../rounds";
import { Levels } from "./levels";
import { RoundChart } from "./round-chart";
import { RoundRoad } from "./round-road";
import { rivalText, rivalWhen, roundStep, type RoundWords, roundWords, saidOf } from "./round-words";
import { ROUND_ID, StartRound } from "./start-round";
import { StepNote } from "./step-note";

const ASKED = z.object({ n: z.coerce.number().int().min(1).max(100_000).optional().catch(undefined) });
const LINK = "inline-flex min-h-6 items-center underline underline-offset-4";
const VERDICT = { helped: "success", no_change: "neutral", worse: "danger", too_early: "neutral", unknown: "neutral" } as const satisfies Record<Verdict["word"], string>;
/** Narrow: a row is one block, its parts under each other. The roles keep it a table for a screen reader. */
const STACKED = "@max-3xl:block @max-3xl:h-auto @max-3xl:min-w-0 @max-3xl:py-0 @max-3xl:whitespace-normal";

/** The three verdicts that are figures, each with the register entry that says what it counts. The others say that there is none. */
const FIGURES = [["helped", "round_helped", "bg-success"], ["no_change", "round_same", ""], ["worse", "round_worse", "bg-destructive"]] as const;
/** The figure each level of the answers is counted as. */
const LEVEL_METRIC = { found: "own_cited", mentioned: "buying_presence", recommended: "answers_recommended", first: "answers_first" } as const satisfies Record<Level, string>;

type Names = Awaited<ReturnType<typeof taskNames>>;

/** A round of three tasks: what is left to do, what is checked while it waits, or what came of it. `header`: the top of the page with its title. */
export async function RoundPage({ siteId, search, deps, header }: { siteId: string; search: Record<string, string | string[] | undefined>; deps: RoundDeps; header: (title: string) => ReactNode }) {
  await requireMember();
  if (!z.uuid().safeParse(siteId).success) notFound();
  const { n } = ASKED.parse(search);
  const [words, round, history, levels] = await Promise.all([roundWords(siteId), withoutQueryValues(roundOf(siteId, n, deps)), withoutQueryValues(historyOf(siteId, deps)), withoutQueryValues(levelsOf(siteId, deps))]);
  const { t } = words;
  if (!round && n !== undefined) notFound();
  const rivals = round?.result && isWorse(round) ? await withoutQueryValues(possibleReasons(siteId, round.result.runId, round.result.before.at)) : [];
  const chart = history && history.points.length > 1 && <RoundChart history={history} rivals={rivals} words={words} />;
  const levelsNow = levels && <Levels view={levels} words={words} />;
  if (!round)
    return (
      <>
        {header(t("rounds.list"))}
        <div className="grid w-full max-w-work min-w-0 gap-10">
          <EmptyState title={t("rounds.empty")} description={t("rounds.emptyHelp")} action={<Link href={`/sites/${siteId}`} className={buttonVariants({ variant: "secondary" })}>{t("tasks.back")}</Link>} />
          {chart}
          {levelsNow}
        </div>
      </>
    );
  const names = await taskNames(siteId, [...round.tasks.map(({ id }) => id), ...round.next]);
  const others = Array.from({ length: round.newest }, (_, i) => round.newest - i).filter((number) => number !== round.number);
  const parts = { siteId, round, names, words, rivals, chart, levels: levelsNow };
  const title = t(round.state === "judged" ? "rounds.result.title" : "rounds.title", { number: round.number });
  return (
    <>
      {header(title)}
      {/* It stays when the state changes, while the title is a new one: so it takes the focus once a round has started. */}
      <div id={ROUND_ID} role="group" aria-label={title} tabIndex={-1} className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10 outline-none" data-testid={`round-${round.state}`}>
        {round.state === "judged" ? <Judged {...parts} /> : round.state === "waiting" ? <Waiting {...parts} /> : <Doing {...parts} />}
        {others.length > 0 && (
          <nav aria-label={t("rounds.result.earlier")} className="flex flex-wrap gap-x-4 text-sm">
            <span className="self-center text-text-secondary">{t("rounds.result.earlier")}</span>
            {others.map((number) => <Link key={number} href={`/sites/${siteId}/round${number === round.newest ? "" : `?n=${number}`}`} className={LINK}>{t("rounds.title", { number })}</Link>)}
          </nav>
        )}
      </div>
    </>
  );
}

type Parts = { siteId: string; round: RoundView; names: Names; words: RoundWords; rivals: RivalChange[]; chart: ReactNode; levels: ReactNode };

/** A task that was dismissed is closed, but nobody did it. */
const doneOf = ({ tasks }: RoundView, { t }: RoundWords) => t("rounds.doneOf", { done: tasks.filter(({ closed }) => closed === "done").length, of: tasks.length });

function Doing({ siteId, round, names, words, chart, levels }: Parts) {
  const { t } = words;
  const at = round.tasks.findIndex(({ closed }) => !closed);
  const first = names.find(({ id }) => id === round.tasks[at]?.id);
  return (
    <>
      <div className="grid gap-5">
        <Conclusion>{doneOf(round, words)}</Conclusion>
        <RoundRoad siteId={siteId} round={round} />
      </div>
      <Panel title={t("rounds.road.tasks")}>
        <Tasks {...{ round, names, words }} />
        {first && <Link href={first.href} className={buttonVariants({ className: "mt-4" })}>{t("addSite.openTask", { number: at + 1 })}</Link>}
      </Panel>
      {chart}
      <div className="grid gap-5">
        {levels}
        <WhereFrom><p>{t("rounds.fixed")}</p></WhereFrom>
      </div>
    </>
  );
}

/** The tasks a round took, each with how it left. */
function Tasks({ round, names, words: { t, short } }: Pick<Parts, "round" | "names" | "words">) {
  return (
    <ol className="grid divide-y divide-border text-sm">
      {round.tasks.map(({ id, closed, closedAt, verdict }, i) => {
        const task = names.find((one) => one.id === id);
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
            <span aria-hidden className="w-4 text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="grid min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              {task && <><Link href={task.href} className="justify-self-start py-0.5 font-medium underline-offset-4 hover:underline focus-visible:underline">{task.title}</Link><span className="text-xs text-muted-foreground">{task.place}</span></>}
            </span>
            {closed && <span className="flex flex-wrap items-center gap-2">{closedAt && <span className="text-xs text-muted-foreground tabular-nums">{short(closedAt)}</span>}<Badge variant={CLOSED[closed]}>{t(`rounds.closed.${closed}`)}</Badge>{verdict?.word === "too_early" && <Badge variant={VERDICT.too_early}>{t("rounds.verdict.too_early")}</Badge>}</span>}
          </li>
        );
      })}
    </ol>
  );
}

async function Waiting({ siteId, round, names, words, chart, levels }: Parts) {
  const { t } = words;
  const step = await roundStep(siteId, round);
  // Without a day the way on is the only thing to do; with one the page itself is what the step leads to.
  const leads = !!round.held && round.held !== "running";
  // The title says already which round it is.
  const said = round.held || (round.dueAt && round.dueAt > new Date()) ? step.said : doneOf(round, words);
  const isBeside = round.watched.pages > 0 || !!round.watched.kept;
  return (
    <>
      <div className="grid gap-5">
        <Conclusion>{said.replace(/\.?$/, ".")}</Conclusion>
        {!step.note?.isFolded && <StepNote note={step.note} />}
        {leads && <Link href={step.href} className={buttonVariants({ className: "justify-self-start" })}>{step.label}</Link>}
        <RoundRoad siteId={siteId} round={round} />
      </div>
      <div className={cn("grid min-w-0 grid-cols-1 gap-x-8 gap-y-10", isBeside && "@4xl/main:grid-cols-2")}>
        <Watch siteId={siteId} watched={round.watched} words={words} />
        <Panel variant="plain" title={t("rounds.road.tasks")}>
          <Tasks {...{ round, names, words }} />
        </Panel>
      </div>
      {chart}
      <div className="grid gap-5">
        {levels}
        {step.note?.isFolded && <WhereFrom><p>{step.note.text}</p></WhereFrom>}
      </div>
    </>
  );
}

/** What was seen of the changed pages so far. A source that is not connected is not known, and says how it could be. */
function Watch({ siteId, watched: { pages, kept, ...seen }, words: { t, format, timeZone } }: { siteId: string; watched: Watched; words: RoundWords }) {
  const count = (hits: number, of: number) => (hits ? <Badge variant={hits >= of ? "success" : "neutral"}>{t("rounds.watch.of", { seen: hits, of })}</Badge> : <Badge variant="neutral">{t("rounds.watch.notYet")}</Badge>);
  const unknown = <Badge variant="neutral">{t("rounds.watch.unknown")}</Badge>;
  const connect = { google: "connectGoogle", bing: "connectBing", bots: "connectLogs" } as const;
  const rows = [
    // A change that is gone from the website is seen, so it is no "not yet".
    { key: "kept", says: !kept?.of ? unknown : <><Badge variant={kept.seen >= kept.of ? "success" : "warning"}>{t("rounds.watch.of", { seen: kept.seen, of: kept.of })}</Badge> <span className="text-xs text-muted-foreground">{t("rounds.watch.at", { when: format.dateTime(kept.at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }) })}</span></> },
    ...(pages ? (["google", "bing", "bots", "cited"] as const).map((key) => {
      const hits = seen[key];
      return { key, says: hits !== null ? count(hits, pages) : key === "cited" ? unknown : <Link href={`/sites/${siteId}/connect`} className={LINK}>{t(`rounds.watch.${connect[key]}`)}</Link> };
    }) : []),
  ] as const;
  return (
    <Panel variant="plain" title={t("rounds.watch.title")} data-testid="watch">
      {(pages > 0 || !!kept) && (
        <dl className="grid divide-y divide-border text-sm">
          {rows.map(({ key, says }) => (
            <div key={key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
              <dt className="min-w-0">{t(`rounds.watch.${key}`)}</dt>
              <dd className="flex flex-wrap items-center gap-2">{says}</dd>
            </div>
          ))}
        </dl>
      )}
      {!pages && <p className="max-w-[56ch] pt-3 text-sm text-text-secondary">{t("rounds.watch.noPages")}</p>}
    </Panel>
  );
}

/** How far the answers go with the firm against point zero and against the measurement before, which may share other questions with this one. What got worse and stands in no row of a task is open. */
function MovedAnswers({ result: { zero, previous }, tasks, t }: { result: NonNullable<RoundView["result"]>; tasks: RoundView["tasks"]; t: RoundWords["t"] }) {
  const sides = ([["zero", zero], ["previous", previous]] as const).flatMap(([against, compared]) => (compared ? [{ against, compared }] : []));
  const known = sides.flatMap(({ against, compared }) => (compared.state === "ok" ? [{ against, compared }] : []));
  const notOf = (against: "zero" | "previous", state: Exclude<Compared["state"], "ok">) => (against === "zero" ? t(`compared.not.${state}`) : t("rounds.result.notPrevious", { why: t(`rounds.why.${state}`) }));
  const isTold = (level: Level) => tasks.some(({ move, moved, verdict }) => verdict?.word === "worse" && moved?.side === "worse" && move?.metric === LEVEL_METRIC[level] && !move.question);
  const isWorse = known.some(({ compared: { levels } }) => LEVELS.some((level) => levels[level].side === "worse" && !isTold(level)));
  return (
    <div data-testid="moved-answers">
      <Closed title={t("rounds.result.moved")} count={known.length ? LEVELS.length : undefined} open={isWorse}>
        {known.length > 0 && (
          <dl className="grid divide-y divide-border text-sm">
            {LEVELS.map((level) => (
              <div key={level} className="grid items-center gap-x-4 gap-y-1 py-2.5 @xl/main:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <dt className="min-w-0">{t(`compared.level.${level}`)}</dt>
                <dd className="grid justify-items-start">
                  {known.map(({ against, compared: { levels } }) => (levels[level].then.of && levels[level].now.of ? <MovedWord key={against} moved={levels[level]} against={against} /> : <span key={against} className="text-xs text-text-secondary">{t("audit.noData")} {t(`compared.${against}`)}</span>))}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="grid gap-1 text-xs text-muted-foreground">
          {sides.map(({ against, compared }) => <p key={against}>{compared.state === "ok" ? t(`rounds.result.pairs.${against}`, compared.pairs) : notOf(against, compared.state)}</p>)}
        </div>
      </Closed>
    </div>
  );
}

/** What competitors changed before a fall, under the changes of the round. Nobody knows whether it has to do with the result, and the text says so. */
function PossibleReasons({ siteId, rivals, words }: Pick<Parts, "siteId" | "rivals" | "words">) {
  const { t } = words;
  return (
    <Panel variant="plain" title={t("rounds.rivals.title")} data-testid="possible-reasons">
      <ul className="grid divide-y divide-border text-sm">
        {rivals.map((one, i) => (
          <li key={i} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
            <span className="min-w-0 [overflow-wrap:anywhere]">{rivalText(one, words)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{rivalWhen(one, words)}</span>
          </li>
        ))}
      </ul>
      <p className="max-w-[56ch] pt-2 text-xs text-muted-foreground">{t("rounds.rivals.about")} <Link href={`/sites/${siteId}/competitors`} className={LINK}>{t("rounds.rivals.link")}</Link></p>
    </Panel>
  );
}

/** The verdicts in one sentence. Changes without one are counted together, and named only when nothing was judged. */
function resultOf(tasks: RoundView["tasks"], t: RoundWords["t"]) {
  const judged = tasks.filter(({ verdict }) => FIGURES.some(([word]) => word === verdict?.word));
  const unjudged = tasks.filter(({ verdict }) => verdict).length - judged.length;
  const said = saidOf(judged.length ? judged : tasks, t);
  return { judged, said: judged.length && unjudged ? `${said.slice(0, -1)}, ${t("rounds.unjudged", { count: unjudged })}.` : said };
}

function Judged({ siteId, round, names, words, rivals, chart, levels }: Parts) {
  const { t, format, timeZone } = words;
  const { number, tasks, result, next } = round;
  const isNewest = number === round.newest;
  const spread = spreadText(tasks.map(({ moved }) => moved?.noise ?? null));
  const before = result?.before;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone });
  const upcoming = next.flatMap((id) => names.find((one) => one.id === id) ?? []);
  const { judged, said } = resultOf(tasks, t);
  const whys = tasks.flatMap(({ id, verdict }) => (verdict?.word === "unknown" ? [{ key: id, label: names.find((one) => one.id === id)?.title ?? "", value: t(`rounds.why.${verdict.why}`), wide: true }] : []));
  const start = isNewest && (upcoming.length ? (
    <Panel title={t("rounds.result.next")} data-testid="next-round">
      <div className="grid gap-5 text-sm">
        <ol className="grid gap-2">
          {upcoming.map((one, i) => (
            <li key={one.id} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2 [overflow-wrap:anywhere]">
              <span aria-hidden className="py-0.5 text-muted-foreground tabular-nums">{i + 1}</span>
              <span><Link href={one.href} className="inline-block min-h-6 py-0.5 font-medium underline-offset-4 hover:underline focus-visible:underline">{one.title}</Link><span className="block text-xs text-muted-foreground">{one.place}</span></span>
            </li>
          ))}
        </ol>
        <div className="grid justify-items-start gap-2">
          <StartRound siteId={siteId} after={number} />
          <p className="text-xs text-muted-foreground">{t("rounds.result.optional")}</p>
        </div>
      </div>
    </Panel>
  ) : <p className="max-w-[56ch] text-sm text-text-secondary">{t("rounds.result.noNext")}</p>);
  return (
    <>
      <div className="grid gap-x-8 gap-y-6 @4xl/main:grid-cols-6">
        <div className="@4xl/main:col-span-6"><Conclusion>{said}</Conclusion></div>
        <div className={cn("grid min-w-0 content-start gap-3", start ? "@4xl/main:col-span-4" : "@4xl/main:col-span-6")}>
          {judged.length > 0 && (
            <FigureRow primary className="grid-cols-[repeat(3,minmax(min-content,1fr))]">
              {FIGURES.map(([word, , mark]) => {
                const count = judged.filter(({ verdict }) => verdict?.word === word).length;
                return <Figure key={word} size="lg" label={t(`rounds.verdict.${word}`)} value={<>{format.number(count)}{count > 0 && mark && <span aria-hidden className={cn("ml-2 inline-block size-3 forced-color-adjust-none", mark)} />}</>} />;
              })}
            </FigureRow>
          )}
          {result && <p className="text-xs text-muted-foreground">{t("rounds.result.measured", { when: day(result.at) })} {t(result.before.isZero ? "rounds.result.beforeZero" : "rounds.result.beforeCycle", { when: day(result.before.at) })}</p>}
          {result && <Link href={`/sites/${siteId}/runs/${result.runId}`} className={cn(LINK, "justify-self-start text-sm")}>{t("report.cycle.title")}</Link>}
        </div>
        {start && <div className="min-w-0 @4xl/main:col-span-2 @4xl/main:row-span-2">{start}</div>}
        {chart && <div className={cn("min-w-0 pt-4", start ? "@4xl/main:col-span-4" : "@4xl/main:col-span-6")}>{chart}</div>}
      </div>
      <Table role="table" aria-label={t("rounds.result.tasks")}>
        <TableHeader className="@max-3xl:hidden">
          <TableRow>
            <TableHead scope="col" className="w-1/2">{t("rounds.result.task")}</TableHead>
            <TableHead scope="col">{t("rounds.result.fromTo")}</TableHead>
            <TableHead scope="col" className="min-w-40">{t("rounds.result.verdict")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className="@max-3xl:block">
          {tasks.map(({ id, move, moved, verdict, closed }) => {
            const task = names.find((one) => one.id === id);
            return (
              <TableRow key={id} role="row" className="@max-3xl:grid @max-3xl:gap-2 @max-3xl:py-3">
                <TableHead scope="row" role="rowheader" className={`${STACKED} h-auto py-2.5 align-top text-sm whitespace-normal text-foreground [overflow-wrap:anywhere]`}>
                  {task && <><Link href={task.href} className="inline-block min-h-6 py-0.5 underline-offset-4 hover:underline focus-visible:underline">{task.title}</Link><span className="block text-xs font-normal text-muted-foreground">{task.place}</span></>}
                </TableHead>
                <TableCell role="cell" className={`${STACKED} h-auto py-2.5 align-top whitespace-normal`}>
                  {/* Where nothing was changed there is no figure to show, only how the task left. */}
                  {closed !== "done" ? closed && <span className="text-text-secondary">{t(`rounds.closed.${closed}`)}</span> : (
                    <>
                      {moved?.then.of && moved.now.of ? t("compared.fromTo", { thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of }) : <span className="text-text-secondary">{t("audit.noData")}</span>}
                      {move && <span className="block text-xs text-muted-foreground">{t(`metrics.${move.metric}.name`)}</span>}
                    </>
                  )}
                </TableCell>
                <TableCell role="cell" className={`${STACKED} h-auto py-2.5 align-top whitespace-normal`}>
                  <Badge variant={verdict ? VERDICT[verdict.word] : "neutral"}>{t(`rounds.verdict.${verdict?.word ?? "none"}`)}</Badge>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {rivals.length > 0 && <PossibleReasons {...{ siteId, rivals, words }} />}
      <div className="grid gap-5">
        {result && <MovedAnswers result={result} tasks={tasks} t={t} />}
        {levels}
        <WhereFrom>
          <Facts className="py-2" items={[...whys, ...FIGURES.map(([word, metric]) => ({ key: word, label: t(`rounds.verdict.${word}`), value: t(`metrics.${metric}.what`), wide: true }))]} />
          {before && <p>{before.compared.state === "ok" ? t("compared.pairs", before.compared.pairs) : t(`rounds.why.${before.compared.state}`)}</p>}
          {before?.compared.state === "ok" && <p>{spread === null ? t("compared.noNoise") : t("compared.noise", { points: spread })}</p>}
          <div className="pt-3"><RoundRoad siteId={siteId} round={round} /></div>
        </WhereFrom>
      </div>
    </>
  );
}
