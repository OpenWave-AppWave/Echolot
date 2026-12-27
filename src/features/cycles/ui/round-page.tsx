import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CLOSED, taskNames } from "@/features/score-report";
import { type Compared, LEVELS, type RoundDeps, type RoundView, type Verdict, type Watched } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { Explain } from "@/platform/shell/explain";
import { MovedWord, spreadText } from "@/platform/shell/moved";
import { levelsOf } from "../levels";
import { historyOf, roundOf } from "../rounds";
import { Levels } from "./levels";
import { RoundChart } from "./round-chart";
import { RoundRoad } from "./round-road";
import { roundStep, type RoundWords, roundWords, saidOf } from "./round-words";
import { ROUND_ID, StartRound } from "./start-round";
import { StepNote } from "./step-note";

const ASKED = z.object({ n: z.coerce.number().int().min(1).max(100_000).optional().catch(undefined) });
const LINK = "inline-flex min-h-6 items-center underline underline-offset-4";
const VERDICT = { helped: "success", no_change: "neutral", worse: "danger", too_early: "warning", unknown: "neutral" } as const satisfies Record<Verdict["word"], string>;
/** Narrow: a row is one block, its parts under each other. The roles keep it a table for a screen reader. */
const STACKED = "@max-3xl:block @max-3xl:h-auto @max-3xl:min-w-0 @max-3xl:py-0 @max-3xl:whitespace-normal";

const TITLE = "round-title";

type Names = Awaited<ReturnType<typeof taskNames>>;

/** A round of three tasks: what is left to do, what is checked while it waits, or what came of it. */
export async function RoundPage({ siteId, search, deps }: { siteId: string; search: Record<string, string | string[] | undefined>; deps: RoundDeps }) {
  await requireMember();
  if (!z.uuid().safeParse(siteId).success) notFound();
  const { n } = ASKED.parse(search);
  const [words, round, history, levels] = await Promise.all([roundWords(siteId), withoutQueryValues(roundOf(siteId, n, deps)), withoutQueryValues(historyOf(siteId, deps)), withoutQueryValues(levelsOf(siteId, deps))]);
  const { t } = words;
  if (!round && n !== undefined) notFound();
  const more = (
    <>
      {history && <RoundChart history={history} words={words} />}
      {levels && <Levels view={levels} words={words} />}
    </>
  );
  if (!round)
    return (
      <div className="grid w-full max-w-work min-w-0 gap-10">
        <h1 className="sr-only">{t("rounds.list")}</h1>
        <EmptyState title={t("rounds.empty")} description={t("rounds.emptyHelp")} action={<Link href={`/sites/${siteId}`} className={buttonVariants({ variant: "secondary" })}>{t("tasks.back")}</Link>} />
        {more}
      </div>
    );
  const names = await taskNames(siteId, [...round.tasks.map(({ id }) => id), ...round.next]);
  const others = Array.from({ length: round.newest }, (_, i) => round.newest - i).filter((number) => number !== round.number);
  const parts = { siteId, round, names, words };
  return (
    // It stays when the state changes, while the title is a new one: so it takes the focus once a round has started.
    <div id={ROUND_ID} role="group" aria-labelledby={TITLE} tabIndex={-1} className="grid w-full max-w-work min-w-0 grid-cols-1 gap-10 outline-none" data-testid={`round-${round.state}`}>
      {round.state === "judged" ? <Judged {...parts} /> : round.state === "waiting" ? <Waiting {...parts} /> : <Doing {...parts} />}
      {more}
      {others.length > 0 && (
        <nav aria-label={t("rounds.result.earlier")} className="flex flex-wrap gap-x-4 text-sm">
          <span className="self-center text-text-secondary">{t("rounds.result.earlier")}</span>
          {others.map((number) => <Link key={number} href={`/sites/${siteId}/round${number === round.newest ? "" : `?n=${number}`}`} className={LINK}>{t("rounds.title", { number })}</Link>)}
        </nav>
      )}
    </div>
  );
}

type Parts = { siteId: string; round: RoundView; names: Names; words: RoundWords };

/** What the page says first. */
const Title = ({ above, children }: { above?: string; children: ReactNode }) => (
  <div className="grid gap-1">
    {above && <p className="text-sm text-text-secondary">{above}</p>}
    <h1 id={TITLE} className="text-2xl font-medium text-balance">{children}</h1>
  </div>
);
const progress = ({ number, tasks }: RoundView, { t }: RoundWords) => t("rounds.progress", { number, done: tasks.filter((one) => one.closed).length, of: tasks.length });

function Doing({ siteId, round, names, words }: Parts) {
  const { t } = words;
  const at = round.tasks.findIndex(({ closed }) => !closed);
  const first = names.find(({ id }) => id === round.tasks[at]?.id);
  return (
    <div className="grid gap-6">
      <Title>{progress(round, words)}</Title>
      <RoundRoad siteId={siteId} round={round} />
      <Tasks {...{ round, names, words }} />
      {first && <Link href={first.href} className={buttonVariants({ className: "justify-self-start" })}>{t("addSite.openTask", { number: at + 1 })}</Link>}
      <p className="text-xs text-muted-foreground">{t("rounds.fixed")}</p>
    </div>
  );
}

/** The tasks a round took, each with how it left. */
function Tasks({ round, names, words: { t, short } }: Omit<Parts, "siteId">) {
  return (
    <ol className="grid text-sm">
      {round.tasks.map(({ id, closed, closedAt, verdict }, i) => {
        const task = names.find((one) => one.id === id);
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-2.5">
            <span aria-hidden className="w-4 text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="grid min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              {task && <><Link href={task.href} className="py-1 font-medium underline underline-offset-4">{task.title}</Link><span className="text-xs text-muted-foreground">{task.place}</span></>}
            </span>
            {closed && <span className="flex flex-wrap items-center gap-2">{closedAt && <span className="text-xs text-muted-foreground tabular-nums">{short(closedAt)}</span>}<Badge variant={CLOSED[closed]}>{t(`rounds.closed.${closed}`)}</Badge>{verdict?.word === "too_early" && <Badge variant={VERDICT.too_early}>{t("rounds.verdict.too_early")}</Badge>}</span>}
          </li>
        );
      })}
    </ol>
  );
}

async function Waiting({ siteId, round, names, words }: Parts) {
  const { t } = words;
  const step = await roundStep(siteId, round);
  // Without a day the way on is the only thing to do; with one the page itself is what the step leads to.
  const leads = !!round.held && round.held !== "running";
  return (
    <>
      <div className="grid gap-5">
        <Title above={progress(round, words)}>{step.said}</Title>
        {leads && <Link href={step.href} className={buttonVariants({ className: "justify-self-start" })}>{step.label}</Link>}
        <StepNote note={step.note} />
        <RoundRoad siteId={siteId} round={round} />
      </div>
      <Watch siteId={siteId} watched={round.watched} words={words} />
      <Panel variant="plain" title={t("rounds.road.tasks")}>
        <Tasks {...{ round, names, words }} />
      </Panel>
    </>
  );
}

/** What was seen of the changed pages so far. A source that is not connected is not known, and says how it could be. */
function Watch({ siteId, watched: { pages, kept, ...seen }, words: { t, format, timeZone } }: { siteId: string; watched: Watched; words: RoundWords }) {
  const count = (hits: number, of: number) => (hits ? <Badge variant={hits >= of ? "success" : "info"}>{t("rounds.watch.of", { seen: hits, of })}</Badge> : <Badge variant="neutral">{t("rounds.watch.notYet")}</Badge>);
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
        <dl className="grid text-sm">
          {rows.map(({ key, says }) => (
            <div key={key} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2.5">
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

/** How far the answers go with the firm against point zero and against the measurement before, which may share other questions with this one. */
function MovedAnswers({ result: { zero, previous }, t }: { result: NonNullable<RoundView["result"]>; t: RoundWords["t"] }) {
  const sides = ([["zero", zero], ["previous", previous]] as const).flatMap(([against, compared]) => (compared ? [{ against, compared }] : []));
  const known = sides.flatMap(({ against, compared }) => (compared.state === "ok" ? [{ against, compared }] : []));
  const notOf = (against: "zero" | "previous", state: Exclude<Compared["state"], "ok">) => (against === "zero" ? t(`compared.not.${state}`) : t("rounds.result.notPrevious", { why: t(`rounds.why.${state}`) }));
  return (
    <Panel variant="plain" title={t("rounds.result.moved")} data-testid="moved-answers">
      {known.length > 0 && (
        <dl className="grid text-sm">
          {LEVELS.map((level) => (
            <div key={level} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2.5">
              <dt className="min-w-0">{t(`compared.level.${level}`)}</dt>
              <dd className="grid justify-items-start">
                {known.map(({ against, compared: { levels } }) => (levels[level].then.of && levels[level].now.of ? <MovedWord key={against} moved={levels[level]} against={against} /> : <span key={against} className="text-xs text-text-secondary">{t("audit.noData")} {t(`compared.${against}`)}</span>))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="grid gap-1 pt-3 text-xs text-muted-foreground">
        {sides.map(({ against, compared }) => <p key={against}>{compared.state === "ok" ? t(`rounds.result.pairs.${against}`, compared.pairs) : notOf(against, compared.state)}</p>)}
      </div>
    </Panel>
  );
}

function Judged({ siteId, round, names, words }: Parts) {
  const { t, format, timeZone } = words;
  const { number, tasks, result, next } = round;
  const isNewest = number === round.newest;
  const spread = spreadText(tasks.map(({ moved }) => moved?.noise ?? null));
  const before = result?.before;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone });
  const upcoming = next.flatMap((id) => names.find((one) => one.id === id) ?? []);
  return (
    <>
      <div className="grid gap-5">
        <Title above={t("rounds.result.title", { number })}>{saidOf(tasks, t)}</Title>
        <Table role="table" aria-label={t("rounds.result.tasks")}>
          <TableHeader className="@max-3xl:hidden">
            <TableRow>
              <TableHead scope="col" className="w-full">{t("rounds.result.task")}</TableHead>
              <TableHead scope="col" className="min-w-52">{t("rounds.result.fromTo")}</TableHead>
              <TableHead scope="col" className="min-w-56">{t("rounds.result.verdict")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody role="rowgroup" className="@max-3xl:block">
            {tasks.map(({ id, move, moved, verdict, closed }) => {
              const task = names.find((one) => one.id === id);
              const why = verdict?.word === "unknown" ? verdict.why : !verdict && closed === "dismissed" ? "dismissed" : null;
              return (
                <TableRow key={id} role="row" className="@max-3xl:grid @max-3xl:gap-2 @max-3xl:py-3">
                  <TableHead scope="row" role="rowheader" className={`${STACKED} h-auto py-2.5 align-top text-sm whitespace-normal text-foreground [overflow-wrap:anywhere]`}>
                    {task && <><Link href={task.href} className="inline-block min-h-6 py-0.5 underline underline-offset-4">{task.title}</Link><span className="block text-xs font-normal text-muted-foreground">{task.place}</span></>}
                  </TableHead>
                  <TableCell role="cell" className={`${STACKED} h-auto py-2.5 align-top whitespace-normal`}>
                    {/* Nothing was changed, so there is no figure to show. */}
                    {closed === "done" && <>{move && <span className="block text-xs text-muted-foreground">{t(`metrics.${move.metric}.name`)}</span>}
                    {moved?.then.of && moved.now.of ? t("compared.fromTo", { thenHits: moved.then.hits, thenOf: moved.then.of, hits: moved.now.hits, of: moved.now.of }) : <span className="text-text-secondary">{t("audit.noData")}</span>}</>}
                  </TableCell>
                  <TableCell role="cell" className={`${STACKED} h-auto py-2.5 align-top whitespace-normal`}>
                    <Badge variant={verdict ? VERDICT[verdict.word] : "neutral"}>{t(`rounds.verdict.${verdict?.word ?? "none"}`)}</Badge>
                    {why && <span className="block pt-1 text-xs text-text-secondary">{t(`rounds.why.${why}`)}</span>}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {result && <p className="text-xs text-muted-foreground">{t(result.before.isZero ? "rounds.result.beforeZero" : "rounds.result.beforeCycle", { when: day(result.before.at) })} {t("rounds.result.measured", { when: day(result.at) })} <Link href={`/sites/${siteId}/runs/${result.runId}`} className={LINK}>{t("report.cycle.title")}</Link></p>}
        {before && (
          <Explain>
            <p>{before.compared.state === "ok" ? t("compared.pairs", before.compared.pairs) : t(`rounds.why.${before.compared.state}`)}</p>
            {before.compared.state === "ok" && <p>{spread === null ? t("compared.noNoise") : t("compared.noise", { points: spread })}</p>}
          </Explain>
        )}
      </div>
      {result && <MovedAnswers result={result} t={t} />}
      {isNewest && (upcoming.length ? (
        <Panel title={t("rounds.result.next")} data-testid="next-round">
          <div className="grid gap-5 text-sm">
            <ol className="grid gap-2">
              {upcoming.map((one, i) => (
                <li key={one.id} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-2 [overflow-wrap:anywhere]">
                  <span aria-hidden className="text-muted-foreground tabular-nums">{i + 1}</span>
                  <span><Link href={one.href} className="inline-block min-h-6 py-0.5 underline underline-offset-4">{one.title}</Link><span className="block text-xs text-muted-foreground">{one.place}</span></span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <StartRound siteId={siteId} after={number} />
              <p className="text-xs text-muted-foreground">{t("rounds.result.optional")}</p>
            </div>
          </div>
        </Panel>
      ) : <p className="max-w-[56ch] text-sm text-text-secondary">{t("rounds.result.noNext")}</p>)}
    </>
  );
}
