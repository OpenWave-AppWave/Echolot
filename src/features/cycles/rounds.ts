import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, ne, notInArray } from "drizzle-orm";
import { doNowIds } from "@/features/score-report/server";
import { dayIn } from "@/lib/days";
import type { Compared, Fraction, History, Moved, RoundDeps, RoundTask, RoundView, TaskMove, Watched } from "@/lib/comparison";
import { localInstant } from "@/lib/local-time";
import { pageKey } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { pageReads } from "@/platform/db/page-read";
import { page, round, run, runStep, site, siteChange, task, taskDecision, UNDER_WAY } from "@/platform/db/schema";
import { AT_LIMIT } from "@/platform/runs/steps";
import { figureOf, isSameFigure, PHRASES } from "./moves";
import { cycleDue, nextStart } from "./plan";
import { changedPages, closingOf, measuredRuns, type RoundPart, type RoundState, roundState } from "./round-state";
import { isCitedIn, verdictOf } from "./verdict";

type Row = typeof task.$inferSelect;
const isRepeated = ({ since, pausedAt }: RoundState["about"]) => !!since && !pausedAt;

/** Why a waiting round has no result yet, and when it is due. */
async function waitOf({ siteId, state, target, about }: RoundState, now: Date): Promise<Pick<RoundView, "held" | "dueAt">> {
  if (state !== "waiting" || !target) return { held: null, dueAt: null };
  const [underWay] = await db.select({ id: run.id, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "cycle"), inArray(run.status, [...UNDER_WAY])));
  // One that stands at its limit keeps every later one from starting.
  if (underWay && (await db.$count(runStep, and(eq(runStep.runId, underWay.id), eq(runStep.status, "waiting"), eq(runStep.errorCode, AT_LIMIT))))) return { held: "limit", dueAt: isRepeated(about) ? target : null };
  if (underWay && underWay.at >= target) return { held: "running", dueAt: target };
  if (!isRepeated(about)) return { held: about.since ? "paused" : "off", dueAt: null };
  // As `planCycles` plans it: a day that has passed is made up for the next morning, and one before the target judges nothing.
  const due = await cycleDue(siteId, about.zone, about.since!);
  const next = due && due <= now ? nextStart(now, about.zone) : due;
  return { held: null, dueAt: next && next > target ? next : target };
}

const askedIn = ({ reasons }: Row) => reasons.map(({ details }) => details.question).find((said) => typeof said === "string") ?? null;
/** The figure of a task with its value in one measurement. */
function moveOf(one: Row, own: Compared | null, phrases: Moved | null, about: Pick<TaskMove, "checkAt" | "isRepeated">): TaskMove | null {
  const found = figureOf(one, own, phrases);
  return found && { metric: found.metric, question: one.matter === "answer_question" ? askedIn(one) : null, today: found.moved?.now.of ? found.moved.now : null, ...about };
}

type Changed = { at: Date; field: string; before: string | null; after: string | null; planned: boolean; markedAt: Date | null; page: string | null };
/** What changed on the website since a moment. A date that moved alone is no change. */
async function changesSince(siteId: string, host: string, from: Date): Promise<Changed[]> {
  const rows = await db
    .select({ at: siteChange.at, field: siteChange.field, before: siteChange.before, after: siteChange.after, planned: siteChange.planned, markedAt: siteChange.markedAt, address: page.address })
    .from(siteChange).leftJoin(page, eq(page.id, siteChange.pageId))
    .where(and(eq(siteChange.siteId, siteId), isNotNull(siteChange.field), ne(siteChange.field, "date"), gte(siteChange.at, from)))
    .orderBy(siteChange.at, siteChange.id);
  return rows.map(({ address, field, ...one }) => ({ ...one, field: field!, page: address && pageKey(address, host) }));
}
/** Whether the tasks of the round made a change: it is on a page of theirs, or on none while one of them is about the whole website. */
const isOfRound = ({ page: at }: Changed, parts: RoundPart[]) => parts.some(({ closed, pages, task: { area } }) => closed?.how === "done" && (at ? pages.includes(at) : !pages.length && area !== "off_site"));

/** The tasks that were done between two moments beside those of the round. */
async function doneBeside({ siteId, taskIds }: RoundState, from: Date, until: Date): Promise<Row[]> {
  const rows = await db.select({ task, decision: taskDecision }).from(taskDecision).innerJoin(task, eq(task.id, taskDecision.taskId))
    .where(and(eq(task.siteId, siteId), notInArray(task.id, taskIds), gt(taskDecision.at, from), lt(taskDecision.at, until))).orderBy(asc(taskDecision.at), asc(taskDecision.id));
  return [...Map.groupBy(rows, (one) => one.task.id).values()].flatMap((of) => (closingOf(of[0].task, of.map(({ decision }) => decision), from, until)?.how === "done" ? [of[0].task] : []));
}

/** What was seen of the changed pages, until a moment. */
async function watchedOf({ siteId, parts, about, openedAt }: RoundState, until: Date): Promise<Watched> {
  const pages = changedPages(parts);
  const [reads, all, [look]] = await Promise.all([
    pageReads(siteId, pages, until),
    changesSince(siteId, about.host, openedAt),
    db.select({ at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "drift"), eq(run.status, "done"))).orderBy(desc(run.createdAt)).limit(1),
  ]);
  // What stands on a page now is what its last change left there.
  const spots = [...Map.groupBy(all.filter((one) => isOfRound(one, parts)), (one) => `${one.page} ${one.field}`).values()];
  const count = (seen: Set<string> | null) => seen && seen.size;
  return {
    pages: pages.length,
    kept: look && spots.length && look.at >= openedAt ? { seen: spots.filter((of) => of.at(-1)!.after !== of[0].before).length, of: spots.length, at: look.at } : null,
    google: count(reads.google), bing: count(reads.bing), bots: count(reads.bots), cited: count(reads.cited),
  };
}

/** A round of a site, the newest without `n`. Null: there is none. */
export async function roundOf(siteId: string, n: number | undefined, deps: RoundDeps, now = new Date()): Promise<RoundView | null> {
  const found = await roundState(siteId, n);
  if (!found) return null;
  const { about, state, parts, judged, early, runs, openedAt, closedAt } = found;
  const look = judged ?? early;
  const [zero, newest] = [runs[0], runs.at(-1)];
  const before = runs.findLast(({ at }) => at <= openedAt) ?? zero;
  const [moved, own, sinceZero, phrases, phrasesThen, wait, watched, next] = await Promise.all([
    look ? deps.compare(siteId, before.id, look.run.id) : null,
    newest ? deps.compare(siteId, newest.id, newest.id) : null,
    judged && !before.isZero ? deps.compare(siteId, zero.id, judged.run.id) : null,
    deps.phrases(siteId),
    look ? deps.phrases(siteId, { from: before.at, to: look.run.at }) : null,
    waitOf(found, now),
    watchedOf(found, judged ? (judged.run.finishedAt ?? judged.run.at) : now),
    state === "judged" && !closedAt ? doNowIds(siteId) : [],
  ]);
  const prior = judged && runs[runs.findIndex(({ id }) => id === judged.run.id) - 1];
  const previous = !judged || !prior || prior.isZero ? null : prior.id === before.id ? moved : await deps.compare(siteId, prior.id, judged.run.id);
  const [changes, beside] = look ? await Promise.all([changesSince(siteId, about.host, before.at), doneBeside(found, before.at, look.run.at)]) : [[], []];
  // What a member says was not planned is not the work of the round, on whatever page it is.
  const others = look ? changes.filter((one) => one.at < look.run.at && ((one.markedAt && !one.planned) || !isOfRound(one, look.parts))) : [];
  const done = [...(look?.parts ?? []).flatMap((one) => (one.closed?.how === "done" ? [one.task] : [])), ...beside];
  // The figures of tasks come from answers that searched, so another model of memory moves none of them.
  const hasNewModel = moved?.state === "ok" && moved.models.some(({ platform }) => !platform.endsWith("_memory"));

  const tasks = (look?.parts ?? parts).map(({ task: one, closed, isStillThere, pages }): RoundTask => {
    // A round is closed only once each of its tasks is: one that came back since had left before.
    const how = closed?.how ?? (closedAt ? "gone" : null);
    const figure = look && closed?.how === "done" ? figureOf(one, moved, phrasesThen) : null;
    const isOfPhrases = figure?.metric === PHRASES;
    const isSiteWide = one.area === "technical" && !pages.length;
    return {
      id: one.id, closed: how, closedAt: closed?.at ?? null,
      move: moveOf(one, own, phrases, { checkAt: wait.dueAt, isRepeated: isRepeated(about) }),
      moved: figure?.moved ?? null,
      verdict: !how || (!look && how === "done") || state === "doing" ? null : verdictOf({
        closed: how, isStillThere, isRead: !look?.unread.has(one.id), isLast: !!look?.isLast,
        // Phrases are compared without the answers, but only answers show whether the page did it.
        why: moved && moved.state !== "ok" && (!isOfPhrases || figure.moved?.side === "better") ? moved.state : null,
        moved: figure?.moved ?? null, isOffSite: one.area === "off_site",
        isCited: isCitedIn(moved, isSiteWide ? null : pages, figure?.key ?? null),
        hasOthers: others.length > 0 || (hasNewModel && !isOfPhrases) || done.some((other) => other.id !== one.id && isSameFigure(other, one)),
      }),
    };
  });
  return {
    number: found.number, newest: found.newest, openedAt, closedAt, state, tasks, ...wait, isSecondWait: !!early, watched,
    result: judged && moved ? { runId: judged.run.id, at: judged.run.at, before: { at: before.at, isZero: before.isZero, compared: moved }, zero: sinceZero ?? moved, previous } : null,
    next,
  };
}

/** The figure a task should move, its value today and the day of the check, also for a task of no round. Null: nothing measures it. */
export async function movesOf(siteId: string, taskId: string, deps: RoundDeps, now = new Date()): Promise<TaskMove | null> {
  const [[one], [about], runs, found] = await Promise.all([
    db.select().from(task).where(and(eq(task.id, taskId), eq(task.siteId, siteId))),
    db.select({ since: site.measureSince, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId)),
    comparedRuns(siteId),
    roundState(siteId),
  ]);
  if (!one || !about || !runs) return null;
  const newest = (runs.newest ?? runs.zero).id;
  const [own, phrases, wait] = await Promise.all([deps.compare(siteId, newest, newest), deps.phrases(siteId), found?.taskIds.includes(taskId) ? waitOf(found, now) : null]);
  return moveOf(one, own, phrases, { checkAt: wait?.dueAt ?? null, isRepeated: !!about.since && !about.pausedAt });
}

/** What the line may show, the first that has data at point zero. */
const LINES = ["buying_presence", "brand_presence", "own_cited"] as const;

/** The line over time with point zero, the noise and what happened. Null before point zero is read. */
export async function historyOf(siteId: string, deps: RoundDeps): Promise<History | null> {
  const runs = await measuredRuns(siteId);
  if (!runs.length) return null;
  const [zero] = runs;
  // shortcut: every measurement is read again for each view; keep the figures of each run once there are more than some dozens.
  const [compared, rounds, [about]] = await Promise.all([
    Promise.all(runs.map(({ id }) => deps.compare(siteId, zero.id, id))),
    db.select({ number: round.number, at: round.openedAt }).from(round).where(eq(round.siteId, siteId)).orderBy(round.number),
    db.select({ zone: site.timeZone, host: site.host }).from(site).where(eq(site.id, siteId)),
  ]);
  if (compared[0].state !== "ok") return null;
  const figureIn = (one: Compared, metric: (typeof LINES)[number]) => (one.state === "ok" ? one.figures.find((figure) => figure.metric === metric && figure.basis === "searched") : undefined);
  const metric = LINES.find((one) => figureIn(compared[0], one)?.now.of) ?? LINES[0];
  const own = figureIn(compared[0], metric);
  /** Whether two shares differ by more than chance; where that is not known, at all. */
  const isFar = (one: Fraction, other: Fraction) => Math.abs(one.hits / one.of - other.hits / other.of) > (own?.noise ?? 0) + 1e-9;
  const pointOf = (one: Compared): Omit<History["points"][number], "runId" | "at"> => {
    const figure = figureIn(one, metric);
    if (one.state !== "ok" || !figure?.now.of || !figure.then.of || !own?.now.of) return { value: null, then: null, pairs: null, isApart: false };
    const { then, now } = figure;
    // Beside the line of point zero it has to say the same as the comparison does.
    return { value: now, then, pairs: one.pairs, isApart: isFar(then, own.now) || isFar(now, own.now) !== isFar(now, then) };
  };
  const some = (value: Fraction | undefined) => (value?.of ? value : null);
  const changes = Map.groupBy(await changesSince(siteId, about.host, zero.at), ({ at }) => dayIn(at, about.zone));
  // A platform that is not named asks the model of point zero.
  let asked = new Map<string, string>();
  const models = compared.flatMap((one, i): History["events"] => {
    if (one.state !== "ok") return [];
    const now = new Map(one.models.map((model) => [model.platform, model.now]));
    const platforms = [...new Set([...asked.keys(), ...now.keys()])].filter((platform) => asked.get(platform) !== now.get(platform));
    asked = now;
    return platforms.length ? [{ kind: "model", at: runs[i].at, platforms }] : [];
  });
  return {
    metric,
    points: runs.map(({ id, at }, i) => ({ runId: id, at, ...pointOf(compared[i]) })),
    zero: some(own?.now), noise: own?.noise ?? null,
    events: [
      ...rounds.map((one) => ({ kind: "round" as const, ...one })),
      ...[...changes].map(([day, of]) => ({ kind: "change" as const, at: localInstant(day, "12:00", about.zone), count: of.length })),
      ...models,
    ].sort((a, b) => a.at.getTime() - b.at.getTime()),
  };
}
