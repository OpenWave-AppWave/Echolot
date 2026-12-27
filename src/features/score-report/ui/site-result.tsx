import { and, eq, inArray } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { cache, type ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Figure } from "@/components/figure";
import { Panel } from "@/components/panel";
import { type ProfileStep, StageProfile } from "@/components/stage-profile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { LevelsView, RoundView } from "@/lib/comparison";
import { db, withoutQueryValues } from "@/platform/db/client";
import { task } from "@/platform/db/schema";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { PointsWord } from "@/platform/shell/moved";
import { stageOf } from "@/features/site-audit";
import type { GateReason } from "../gate";
import { resultOf } from "../read";
import type { StagePoints } from "../rubric";
import { bottleneckOf, weightsFor } from "../score";
import { codeName, type Format, placeName, type T, titleOf } from "./guide-text";

/** Read once per request: the next step and the result speak of the same tasks. */
export const resultNow = cache((siteId: string) => withoutQueryValues(resultOf(siteId)));
export const taskPath = (siteId: string, taskId: string) => `/sites/${siteId}/tasks/${taskId}`;

/** These tasks in the order given, also those that are out of the queue. */
export async function roundTasks(siteId: string, ids: string[]) {
  const rows = await withoutQueryValues(db.select().from(task).where(and(eq(task.siteId, siteId), inArray(task.id, ids))));
  return ids.flatMap((id) => rows.find((one) => one.id === id) ?? []);
}
/** The same in words, for the page of a round. */
export async function taskNames(siteId: string, ids: string[]) {
  const [t, rows] = await Promise.all([getTranslations(), roundTasks(siteId, ids)]);
  return rows.map((one) => ({ id: one.id, title: titleOf(one, t), place: placeName(one, t), href: taskPath(siteId, one.id) }));
}

/** The first thing to do now, for the one next step of every page of the site; null before the first score. `round`: one with a task to do, which then comes from it. */
export async function nextTask(siteId: string, round?: RoundView | null) {
  const [t, { work }] = await Promise.all([getTranslations(), resultNow(siteId)]);
  const at = round?.tasks.findIndex(({ closed }) => !closed) ?? -1;
  const [open] = work && round && at >= 0 ? await roundTasks(siteId, [round.tasks[at].id]) : [];
  if (open) return { id: open.id, title: titleOf(open, t), href: taskPath(siteId, open.id), number: at + 1, of: round!.tasks.length, round: round!.number };
  const first = work?.now[0];
  if (work && !first) return "nothing";
  return first ? { id: first.id, title: titleOf(first, t), href: taskPath(siteId, first.id), number: 1, of: work.now.length } : null;
}

/** How many tasks there are to do; those that are held back do not count. Null: before the score of point zero nobody knows. */
export async function openTasks(siteId: string) {
  const { work } = await resultNow(siteId);
  return work && work.now.length + work.rest.length;
}

/** How many tasks of now are left: of the round, or without one the first of the queue. Null: before the score of point zero nobody knows. */
export async function tasksOfNow(siteId: string, round: RoundView | null) {
  const { work } = await resultNow(siteId);
  return work && (round ? round.tasks.filter(({ closed }) => !closed).length : work.now.length);
}

const TONE = { works: "success", partial: "warning", gap: "danger", needs_access: "neutral" } as const;

/** The five stages with the score they add up to. Nothing before the first measurement. `levels`: what a repeated measurement is held against. */
export async function SiteResult({ id, search, levels }: { id: string; search: Record<string, string | string[] | undefined>; levels?: LevelsView | null }) {
  const [t, format, { timeZone, live, uncounted, scored, withdrawn, work }] = await Promise.all([getTranslations(), getFormatter(), resultNow(id)]);
  if (!live && !scored && !uncounted) return null;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  const counted = !live && !uncounted ? scored : null;
  const stages = live ?? counted?.stages;
  const note = live ? t("score.live") : uncounted ? t("score.notCounted", { when: day(uncounted) }) : t(scored!.score === null ? "score.noScore" : "score.unit", { when: day(scored!.at) });
  // The open stage stays open behind the sheet.
  const open = stageOf(search);
  const here = `/sites/${id}${open ? `?stage=${open}` : ""}`;
  const missing = counted ? missingOf(counted.gate, t) : [];
  // A trial and point zero have nothing before them.
  const moved = counted?.kind === "cycle" ? levels : null;
  const fell = moved?.levels.filter(({ sinceZero }) => sinceZero === "worse").map(({ stage }) => t(`score.stage.${stage}`)) ?? [];
  /** The word of a stage, and when it got worse the way to what repairs it. */
  const movedOf = (stage: StagePoints["stage"]) => {
    const one = moved?.levels.find((level) => level.stage === stage);
    if (!one) return null;
    const isWorse = one.sinceZero === "worse" || one.sincePrevious === "worse";
    const repair = isWorse && work ? [...work.now, ...work.rest, ...work.waiting].find((task) => task.stage === stage) : null;
    return (
      <span className="block pt-1">
        {/* Alone the word is enough; beside another comparison it says with what. */}
        {one.sinceZero === "same" && (one.sincePrevious === "same" || one.sincePrevious === null) ? <span className="block text-muted-foreground">{t("compared.same")}</span> : <PointsWord then={one.zero} now={one.now} side={one.sinceZero} against="zero" />}
        {one.differs && <span className="block">{t(`compared.pointsNot.${one.differs}`)}</span>}
        {one.sincePrevious !== "same" && <PointsWord then={one.previous} now={one.now} side={one.sincePrevious} against="previous" />}
        {isWorse && !one.missing.length && <span className="block">{t("compared.reasonUnknown")}</span>}
        {/* Above the link that covers the whole stage. */}
        {repair && <Link href={taskPath(id, repair.id)} className="relative inline-flex min-h-6 items-center underline underline-offset-4">{t("compared.toTask")}<span className="sr-only">: {titleOf(repair, t)}</span></Link>}
      </span>
    );
  };
  return (
    <Panel variant="plain" title={t("score.stages")} data-testid="site-result">
      {/* On a wide page the score stands beside the stages it adds up. */}
      <div className="grid gap-6 @3xl/main:grid-cols-[13rem_minmax(0,1fr)] @3xl/main:gap-x-8">
        <div className="grid content-start" data-testid="score">
          <Figure label={t("metrics.site_score.name")} value={!counted || counted.score === null ? null : format.number(counted.score)} note={counted ? <>{note} <FigureLink metric="site_score" href={`${here}${open ? "&" : "?"}figure=site_score`} /></> : note} />
          {moved && (
            <div data-testid="score-moved">
              <PointsWord then={moved.score.zero} now={moved.score.now} side={moved.score.sinceZero} against="zero" />
              {moved.score.differs && <p className="text-xs text-muted-foreground">{t(`compared.pointsNot.${moved.score.differs}`)}</p>}
              <PointsWord then={moved.score.previous} now={moved.score.now} side={moved.score.sincePrevious} against="previous" />
              {moved.score.sinceZero === "worse" && <p className="text-xs text-muted-foreground">{fell.length ? t("compared.reasonMissing", { list: format.list(fell) }) : t("compared.reasonUnknown")}</p>}
            </div>
          )}
        </div>
        <div className="grid min-w-0 content-start gap-6">
          {live && <p className="text-sm">{t("score.under")}</p>}
          {stages && <StageProfile label={t("score.stages")} steps={stages.map((one) => ({ ...withMoved(stepOf(one, !!live, t, format, true), movedOf(one.stage)), href: live || one.verdict === null ? undefined : `/sites/${id}?stage=${one.stage}#evidence` }))} stopsAt={live ? undefined : stopOf(stages)} />}
          {(counted || scored?.recounted || withdrawn.length > 0) && (
            <div className="grid justify-items-start gap-2 text-sm [overflow-wrap:anywhere]">
              {counted && (
                <details>
                  <summary className="w-fit cursor-pointer">{t("score.reasons")}</summary>
                  <div className="grid max-w-[56ch] gap-5 pt-2">
                    <p data-testid="bottleneck">{bottleneckText(counted.stages, t, format)}</p>
                    <Facts items={counted.stages.map((one) => ({ key: `${one.stage}`, label: t(`score.stage.${one.stage}`), value: stepOf(one, false, t, format).reason, wide: true }))} />
                  </div>
                </details>
              )}
              {missing.length > 0 && (
                <details data-testid="incomplete">
                  <summary className="w-fit cursor-pointer">{t("score.incomplete")}</summary>
                  <p className="max-w-[56ch] pt-1 text-text-secondary">{t("score.gap", { list: format.list(missing) })} {t("report.gapHelp")}</p>
                </details>
              )}
              {(scored?.recounted || withdrawn.length > 0) && (
                <div className="grid justify-items-start gap-2" data-testid="recounted">
                  {scored?.recounted && (
                    <details>
                      <summary className="w-fit cursor-pointer">{t("tasks.list.recounted", { when: day(scored.recounted) })}</summary>
                      <p className="max-w-[56ch] pt-1 text-text-secondary">{t("score.recounted", { when: day(scored.recounted) })}</p>
                    </details>
                  )}
                  {withdrawn.length > 0 && <Link href={`/sites/${id}/tasks?list=closed`} className={LINK}>{t("score.withdrawn", { count: withdrawn.length })}</Link>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {counted && search.figure === "site_score" && <ScoreSheet back={here} scored={counted} measured={day(counted.at)} t={t} format={format} />}
    </Panel>
  );
}

const withMoved = (step: ProfileStep, moved: ReactNode): ProfileStep => (moved ? { ...step, reason: <>{step.reason}{moved}</> } : step);

/** The score as it is added up: the points of each stage, and what they bring of the weight of the stage. */
function ScoreSheet({ back, scored: { score, stages, businessType, readWith }, measured, t, format }: { back: string; scored: NonNullable<Awaited<ReturnType<typeof resultOf>>["scored"]>; measured: string; t: T; format: Format }) {
  const weights = weightsFor(businessType);
  const unread = stages.filter(({ points }) => points === null).map(({ stage }) => t(`score.stage.${stage}`));
  return (
    <FigureSheet metric="site_score" value={score === null ? t("figure.scoreNone", { stages: format.list(unread) }) : t("audit.of", { count: score, all: 100 })} of={t("figure.scoreOf")} measured={measured} reference={t("score.comparedLater")} back={back}>
      <Table aria-label={t("figure.rows")}>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{t("figure.stage")}</TableHead>
            <TableHead scope="col" className="text-right">{t("figure.points")}</TableHead>
            <TableHead scope="col" className="text-right whitespace-normal">{t("figure.adds")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {stages.map(({ stage, points }) => (
            <TableRow key={stage}>
              <TableHead scope="row" className="h-auto py-2 whitespace-normal">{stage}. {t(`score.stage.${stage}`)}</TableHead>
              <TableCell className="text-right">{points === null ? t("audit.noData") : t("audit.of", { count: points, all: 3 })}</TableCell>
              <TableCell className="text-right">{points === null ? t("audit.noData") : t("figure.addsOf", { value: format.number((points * weights[stage]) / 3, { maximumFractionDigits: 1 }), weight: weights[stage] })}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">{t("figure.scoreRule")}</p>
      {readWith && <p className="text-sm [overflow-wrap:anywhere]" data-testid="read-with">{t("score.readWith", { model: readWith.canonical ?? readWith.model, version: readWith.promptVersion })}</p>}
    </FigureSheet>
  );
}

/** Code builds the sentence from the points and what decided them; no model takes part. */
export function bottleneckText(stages: StagePoints[], t: T, format: Format): string {
  const found = bottleneckOf(stages);
  if (found.state === "none") return t("score.none");
  if (found.state === "unknown") return t("score.unknown", { stages: format.list(found.unread.map((stage) => t(`score.stage.${stage}`))) });
  const { stage, points, isWeakest, needsAccess, isUnseen, holdsLater, because } = found;
  // Why nobody saw it is said where the check is explained.
  if (isUnseen && because) return `${t(needsAccess ? "score.access" : "score.unseen", { stage, points, name: t(`score.stage.${stage}`), first: codeName(because, t) })} ${t(`audit.checks.${because}.what`)}`;
  return [
    t(isWeakest ? "score.weakest" : "score.stops", { stage, points, name: t(`score.stage.${stage}`) }),
    !isWeakest && t(`score.matters.${stage}`),
    because && t("score.start", { first: codeName(because, t) }),
    holdsLater && t("score.holds"),
  ].filter(Boolean).join(" ");
}
export const stopOf = (stages: StagePoints[]) => {
  const found = bottleneckOf(stages);
  return found.state === "known" && !found.isWeakest && !found.isUnseen ? `${found.stage}` : undefined;
};

/** One stage of the profile: its word, its points and what keeps it from more. `isShort`: only the first thing, and how many more there are. */
export function stepOf({ stage, verdict, points, missing, unread }: StagePoints, isLive: boolean, t: T, format: Format, isShort = false): ProfileStep {
  const names = (codes: string[]) => {
    const all = codes.filter(Boolean).map((code) => codeName(code, t));
    return isShort && all.length > 1 ? `${all[0]} (+${all.length - 1})` : format.list(all);
  };
  // Three at most: the rest stands with the evidence.
  const reason = verdict === null && isLive ? t("score.checking")
    : points === 3 ? (isShort ? "" : t("score.won"))
    : verdict === "needs_access" ? t("score.needsAccess", { list: names(unread) })
    : points === null ? (unread.length ? t("score.unread", { list: names(isShort ? unread : unread.slice(0, 3)) }) : t("score.unreadAll"))
    : missing.some(Boolean) ? [t("score.open", { list: names(missing) }), !isShort && unread.length > 0 && t("score.unread", { list: names(unread) })].filter(Boolean).join(" ")
    : unread.length ? t("score.unread", { list: names(unread) })
    // Beside the score on the overview these two would only say the number again.
    : isShort ? "" : t("score.openPoints");
  const about = { key: `${stage}`, name: t(`score.stage.${stage}`), reason };
  return verdict === null ? { ...about, verdict } : { ...about, verdict: t(`audit.verdict.${verdict}`), tone: TONE[verdict], score: points === null ? undefined : { points, of: 3 } };
}

/** Each missing thing once: a stage without a word has no evidence either. */
export const missingOf = (gate: GateReason[], t: T) => [...new Set(gate.map((reason) => {
  const stage = /^stage_(\d)_/.exec(reason)?.[1];
  if (stage) return t("score.gate.stage", { stage });
  return reason.startsWith("metric_") ? t("score.gate.metric", { name: t(`metrics.${reason.slice("metric_".length)}.name`) }) : t(`score.gate.${reason}`);
}))];

export const LINK = "inline-block min-h-6 underline underline-offset-4";
/** The words that lead to the tasks that are held back. */
export const toHeld = (siteId: string) => function Held(words: ReactNode) {
  return <Link href={`/sites/${siteId}/tasks?list=held`} className={LINK}>{words}</Link>;
};
