import { getFormatter, getTranslations } from "next-intl/server";
import { cn } from "cn";
import Link from "next/link";
import { cache, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/empty-state";
import { Figure } from "@/components/figure";
import { Panel } from "@/components/panel";
import { type ProfileStep, StageProfile } from "@/components/stage-profile";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { FigureLink, FigureSheet } from "@/platform/shell/figure-sheet";
import { reportOf } from "@/features/answers/server";
import type { GateReason } from "../gate";
import { type OpenTask, resultOf } from "../read";
import type { StagePoints } from "../rubric";
import { bottleneckOf, weightsFor } from "../score";
import { summaryOf } from "../summary";
import { codeName, type Format, placeName, type T, titleOf } from "./guide-text";
import { Summary } from "./summary";

/** Read once per request: the next step and the result speak of the same tasks. */
export const resultNow = cache((siteId: string) => withoutQueryValues(resultOf(siteId)));
export const taskPath = (siteId: string, taskId: string) => `/sites/${siteId}/tasks/${taskId}`;

/** The first thing to do now, for the one next step of every page of the site; null before the first score. */
export async function nextTask(siteId: string) {
  const [t, { work }] = await Promise.all([getTranslations(), resultNow(siteId)]);
  const first = work?.now[0];
  if (work && !first) return "nothing";
  return first ? { title: titleOf(first, t), href: taskPath(siteId, first.id), number: 1, of: work.now.length } : null;
}

/** How many tasks there are to do; those that are held back do not count. Null: before the score of point zero nobody knows. */
export async function openTasks(siteId: string) {
  const { work } = await resultNow(siteId);
  return work && work.now.length + work.rest.length;
}

const TONE = { works: "success", partial: "warning", gap: "danger", needs_access: "neutral" } as const;
/** Where the evidence of each stage stands on the page. */
const EVIDENCE = { 1: "#index-checks", 2: "#candidate-checks", 3: "#audit-checks", 4: "#understanding-checks", 5: "#citation-checks" } as const;

/** The score, what stops the website and at most three things to do. Nothing before the first measurement. */
export async function SiteResult({ id, search, google }: { id: string; search: Record<string, string | string[] | undefined>; /** The figure of positions, which stands also before the first score. */ google?: ReactNode }) {
  const [t, format, { timeZone, live, uncounted, scored, work, withdrawn }] = await Promise.all([getTranslations(), getFormatter(), resultNow(id)]);
  if (!live && !scored && !uncounted) return google;
  const day = (at: Date) => format.dateTime(at, { dateStyle: "long", timeZone });
  const stages = live ?? (uncounted ? null : scored?.stages);
  const unread = scored?.stages.filter(({ points }) => points === null).map(({ stage }) => t(`score.stage.${stage}`)) ?? [];
  const note = live ? t("score.live") : uncounted ? t("score.notCounted", { when: day(uncounted) }) : scored!.score === null ? t("score.noPoints", { stages: format.list(unread), when: day(scored!.at) }) : `${t("score.unit", { when: day(scored!.at) })} ${t("score.comparedLater")}`;
  const counted = !live && !uncounted && scored;
  // Its three sentences lead, and the second of them says what stops the website.
  const zero = counted && counted.kind === "point_zero" ? counted : null;
  const said = zero && (await withoutQueryValues(reportOf(id, zero.runId, true)));
  return (
    <div className="grid min-w-0 gap-10" data-testid="site-result">
      {zero && <Summary siteId={id} summary={summaryOf({ answers: said?.answers ?? [], stages: zero.stages, first: work?.now[0] ?? null, waiting: work?.waiting.length ?? 0 })} stages={zero.stages} language={said?.us.language ?? null} more={<Link href={`/sites/${id}/runs/${zero.runId}`} className="inline-flex min-h-6 items-center text-sm underline underline-offset-4">{t("report.open")}</Link>} t={t} format={format} />}
      <div className="grid max-w-2xl" data-testid="score">
        <Figure size="lg" label={t("metrics.site_score.name")} value={!counted || counted.score === null ? null : format.number(counted.score)} note={counted ? <>{note} <FigureLink metric="site_score" href={`/sites/${id}?figure=site_score`} /></> : note} />
      </div>
      {counted && counted.readWith && <p className="max-w-2xl text-sm [overflow-wrap:anywhere]" data-testid="read-with">{t("score.readWith", { model: counted.readWith.canonical ?? counted.readWith.model, version: counted.readWith.promptVersion })}</p>}
      {(scored?.recounted || withdrawn.length > 0) && (
        <div className="grid max-w-2xl gap-2 text-sm [overflow-wrap:anywhere]" data-testid="recounted">
          {scored?.recounted && <p>{t("score.recounted", { when: day(scored.recounted) })}</p>}
          {withdrawn.length > 0 && (
            <>
              <p>{t("score.withdrawn")}</p>
              <ul className="grid gap-1">
                {withdrawn.map((one) => (
                  <li key={one.id}>
                    <Link href={taskPath(id, one.id)} className="inline-flex min-h-6 items-center underline underline-offset-4">{titleOf(one, t)}</Link> <span className="text-muted-foreground">{placeName(one, t)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
      {google}
      {counted && search.figure === "site_score" && <ScoreSheet siteId={id} scored={counted} measured={day(counted.at)} t={t} format={format} />}
      {stages && (
        <Panel variant="plain" title={t("score.stages")}>
          <div className="grid gap-6">
            {!zero && <p className="max-w-2xl text-sm" data-testid="bottleneck">{live ? t("score.under") : bottleneckText(stages, t, format)}</p>}
            <StageProfile label={t("score.stages")} steps={stages.map((one) => stepOf(one, !!live, t, format))} stopsAt={live ? undefined : stopOf(stages)} />
            {!live && scored!.gate.length > 0 && <p className="max-w-2xl text-xs text-muted-foreground" data-testid="incomplete">{t("score.gap", { list: format.list(missingOf(scored!.gate, t)) })}{zero && ` ${t("report.gapHelp")}`}</p>}
          </div>
        </Panel>
      )}
      {work && <DoNow siteId={id} work={work} t={t} />}
    </div>
  );
}

/** The score as it is added up: the points of each stage, and what they bring of the weight of the stage. */
function ScoreSheet({ siteId, scored: { score, stages, businessType }, measured, t, format }: { siteId: string; scored: NonNullable<Awaited<ReturnType<typeof resultOf>>["scored"]>; measured: string; t: T; format: Format }) {
  const weights = weightsFor(businessType);
  const unread = stages.filter(({ points }) => points === null).map(({ stage }) => t(`score.stage.${stage}`));
  return (
    <FigureSheet metric="site_score" value={score === null ? t("figure.scoreNone", { stages: format.list(unread) }) : t("audit.of", { count: score, all: 100 })} of={t("figure.scoreOf")} measured={measured} reference={t("score.comparedLater")} back={`/sites/${siteId}`}>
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

/** One stage of the profile: its word, its points and what keeps it from more. */
export function stepOf({ stage, verdict, points, missing, unread }: StagePoints, isLive: boolean, t: T, format: Format): ProfileStep {
  const names = (codes: string[]) => format.list(codes.filter(Boolean).map((code) => codeName(code, t)));
  // Three at most: the rest stands with the evidence.
  const reason = verdict === null && isLive ? t("score.checking")
    : points === 3 ? t("score.won")
    : verdict === "needs_access" ? t("score.needsAccess", { list: names(unread) })
    : points === null ? (unread.length ? t("score.unread", { list: names(unread.slice(0, 3)) }) : t("score.unreadAll"))
    : missing.some(Boolean) ? [t("score.open", { list: names(missing) }), unread.length > 0 && t("score.unread", { list: names(unread) })].filter(Boolean).join(" ")
    : unread.length ? t("score.unread", { list: names(unread) }) : t("score.openPoints");
  const about = { key: `${stage}`, name: t(`score.stage.${stage}`), reason, href: isLive || verdict === null ? undefined : EVIDENCE[stage] };
  return verdict === null ? { ...about, verdict } : { ...about, verdict: t(`audit.verdict.${verdict}`), tone: TONE[verdict], score: points === null ? undefined : { points, of: 3 } };
}

/** Each missing thing once: a stage without a word has no evidence either. */
export const missingOf = (gate: GateReason[], t: T) => [...new Set(gate.map((reason) => {
  const stage = /^stage_(\d)_/.exec(reason)?.[1];
  if (stage) return t("score.gate.stage", { stage });
  return reason.startsWith("metric_") ? t("score.gate.metric", { name: t(`metrics.${reason.slice("metric_".length)}.name`) }) : t(`score.gate.${reason}`);
}))];

const LINK = "inline-block min-h-6 underline underline-offset-4";
/** The words that lead to the tasks that are held back. */
export const toHeld = (siteId: string) => function Held(words: ReactNode) {
  return <Link href={`/sites/${siteId}/tasks?list=held`} className={LINK}>{words}</Link>;
};

function DoNow({ siteId, work: { now, rest, waiting, isShut }, t }: { siteId: string; work: NonNullable<Awaited<ReturnType<typeof resultOf>>["work"]>; t: T }) {
  const isWaiting = isShut && waiting.length > 0;
  return (
    <Panel title={t("score.now")} description={now.length ? t("score.nowHelp") : undefined} data-testid="do-now">
      {now.length ? (
        <div className="grid gap-3">
          <ol className="-mx-2 grid">
            {now.map((one, i) => <QueueRow key={one.id} siteId={siteId} task={one} number={i + 1} t={t} />)}
          </ol>
          {(rest.length > 0 || isWaiting) && (
            <p className="max-w-2xl text-xs text-muted-foreground">
              {rest.length > 0 && <Link href={`/sites/${siteId}/tasks`} className={LINK}>{t("score.more", { count: rest.length })}</Link>} {isWaiting && t.rich("score.shut", { count: waiting.length, link: toHeld(siteId) })}
            </p>
          )}
        </div>
      ) : (
        <EmptyState headingLevel={3} title={t("score.empty")} description={isWaiting ? t.rich("score.emptyShut", { link: toHeld(siteId) }) : t("score.emptyHelp")} />
      )}
    </Panel>
  );
}

/** A task that is not closed; `number`: its place in the queue, for one that is in it. */
export function QueueRow({ siteId, task, number, t }: { siteId: string; task: OpenTask; number?: number; t: T }) {
  return (
    <li className={cn("relative grid gap-x-2 px-2 py-3 text-sm hover:bg-accent", number && "grid-cols-[1.5rem_minmax(0,1fr)]")}>
      {number && <span aria-hidden className="text-muted-foreground tabular-nums">{number}</span>}
      <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link href={taskPath(siteId, task.id)} className="font-medium outline-offset-2 after:absolute after:inset-0">{titleOf(task, t)}</Link>
          {task.state === "accepted" && <Badge variant="info">{t("tasks.state.accepted")}</Badge>}
        </p>
        <p className="max-w-2xl text-text-secondary">{t(`tasks.matter.${task.matter}.why`)}</p>
        <p className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
          <span>{placeName(task, t)}</span>
          <span>{t(`tasks.effort.${task.effort}`)}</span>
          <span>{t(`tasks.owner.${task.owner}`)}</span>
        </p>
      </div>
    </li>
  );
}
