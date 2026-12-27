import { cn } from "cn";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Facts } from "@/components/facts";
import { Figure } from "@/components/figure";
import { Panel } from "@/components/panel";
import { StageProfile } from "@/components/stage-profile";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ReportAnswers, ReportClaims, ReportPlatforms, ReportSources } from "@/features/answers";
import { type Analysis, analysisOf, compare } from "@/features/answers/server";
import { detailsIn, ReportComparison } from "@/features/site-audit";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { type PanelSetting, type SourceKind, UNDER_WAY } from "@/platform/db/schema";
import { groupsOf, type TaskGroup } from "../groups";
import { HORIZONS, horizonsOf, type Waits } from "../horizons";
import { notCheckedOf } from "../not-checked";
import { doNow } from "../queue";
import type { BriefDeps } from "../brief/data";
import { registerFor } from "../disputes";
import { doneOf } from "../done-read";
import { inOrder, type MapTopic, onMap } from "../question-map";
import { confirmedPanels, connectedSources, mapOf, type OpenTask, plannedTasks, pointZeroOf, readSources, scoredRun, type TaskRow } from "../read";
import type { StagePoints } from "../rubric";
import { summaryOf } from "../summary";
import { DoneList } from "./done-list";
import { gapText } from "./gap-text";
import { codeName, type Format, foundName, placeName, type T, titleOf } from "./guide-text";
import { PrintButton } from "./print-button";
import { MARK, oursText, websiteText } from "./question-map";
import { missingOf, stepOf, stopOf, taskPath } from "./site-result";
import { FirstPage } from "./report-first";
import { Summary } from "./summary";
import { STATE } from "./task-page";

type Scored = NonNullable<Awaited<ReturnType<typeof scoredRun>>>;

/** Point zero, or a repeated measurement, which starts by itself: one that failed has nothing to say and nobody to start it again. */
async function measuredOf(siteId: string, runId: string) {
  if (!z.uuid().safeParse(siteId).success || !z.uuid().safeParse(runId).success) return null;
  const found = await withoutQueryValues(pointZeroOf(siteId, runId, ["point_zero", "cycle"]));
  return found?.kind === "cycle" && found.status === "failed" ? null : found;
}

/** The name of the page, also when there is no such report. */
export async function reportTitle(siteId: string, runId: string) {
  const [t, zero] = await Promise.all([getTranslations(), measuredOf(siteId, runId)]);
  return t(!zero ? "site.noView.title" : zero.kind === "cycle" ? "report.cycle.title" : "report.title");
}

/**
 * The report of point zero or of a repeated measurement, which is held against point zero, in the order it is read and
 * printed. Every figure comes from this run, whatever was measured later; the plan shows the tasks as they are now. `topics`, `joined`: what other features know.
 */
export async function Report({ siteId, runId, topicsOf, joined, before }: { siteId: string; runId: string; /** What was there before the run, as another feature shows it. */ before?: (at: Date) => ReactNode; topicsOf: (siteId: string) => Promise<MapTopic[]>; joined: Parameters<typeof ReportComparison>[0]["joined"] & Pick<BriefDeps, "registerOf" | "contradictions"> }) {
  const [t, format, locale, zero] = await Promise.all([getTranslations(), getFormatter(), getLocale(), measuredOf(siteId, runId)]);
  if (!zero) notFound();
  const isCycle = zero.kind === "cycle";
  const title = t(isCycle ? "report.cycle.title" : "report.title");
  const { site } = zero;
  const back = <Link href={`/sites/${siteId}`} className={buttonVariants({ variant: "secondary" })}>{t("tasks.back")}</Link>;
  const isRunning = (UNDER_WAY as readonly string[]).includes(zero.status);
  if (isRunning || zero.status === "failed")
    return (
      <section className="grid max-w-xl justify-items-start gap-3" data-testid="report-waits">
        <h1 className="text-2xl font-medium">{title}</h1>
        <p className="text-sm">{t(isRunning ? "report.running" : "report.failed")}</p>
        {back}
      </section>
    );
  const [data, scored, map, tasks, topics, connected, read, confirmed] = await Promise.all([withoutQueryValues(analysisOf(siteId, runId)), withoutQueryValues(scoredRun(siteId, runId)), withoutQueryValues(mapOf(siteId, runId)), withoutQueryValues(plannedTasks(siteId)), withoutQueryValues(topicsOf(siteId)), withoutQueryValues(connectedSources(siteId)), withoutQueryValues(readSources(siteId, zero.at)), withoutQueryValues(confirmedPanels(siteId))]);
  const done = await withoutQueryValues(joined.openDisagreements(siteId).then(async (open) => doneOf(siteId, zero, open === null ? null : await registerFor(siteId, joined))));
  const from = isCycle ? (await withoutQueryValues(comparedRuns(siteId)))?.zero : null;
  const compared = from ? await withoutQueryValues(compare(siteId, from.id, runId)) : undefined;
  const work = scored && doNow(tasks.filter(({ state }) => state === "open" || state === "accepted") as OpenTask[], scored);
  const day = format.dateTime(zero.at, { dateStyle: "long", timeZone: site.timeZone });
  const [regions, languages] = (["region", "language"] as const).map((type) => new Intl.DisplayNames(locale, { type }));
  // Where the assistants were asked from is stored with the run; the profile may have changed since.
  const place = data?.measured.platforms.find(({ plan }) => plan?.country)?.plan ?? site;
  const language = data?.measured.platforms.find(({ plan }) => plan)?.plan?.language ?? site.language;
  const asked = data?.measured.platforms.filter(({ plan }) => plan?.state === "ready") ?? [];
  const noData = t("audit.noData");
  // Called here to know whether there is one: the contents name only what stands below.
  const comparison = await ReportComparison({ siteId, runId, joined });
  // What follows the first page, in the order it is read. A part without a title is another feature's and is not in the contents.
  const parts: { id: string; title?: string; part: ReactNode }[] = [
    { id: "report-summary", title: t("report.summary"), part: scored ? <Summary siteId={siteId} isCycle={isCycle} summary={summaryOf({ answers: data?.report.answers ?? [], stages: scored.stages, first: work?.now[0] ?? null, waiting: work?.waiting.length ?? 0 })} stages={scored.stages} language={language} t={t} format={format} /> : <Panel variant="plain" title={t("report.summary")}><p className="text-sm">{t("report.noScore")}</p></Panel> },
    { id: "report-score", title: t("report.score"), part: <Score scored={scored} day={day} recounted={scored?.recounted ? format.dateTime(scored.recounted, { dateStyle: "long", timeZone: site.timeZone }) : null} language={language} t={t} format={format} /> },
    { id: "report-before", part: isCycle ? null : before?.(zero.at) },
    { id: "report-gate", title: t("report.cycle.gate"), part: isCycle && scored && <Gate scored={scored} t={t} /> },
    { id: "report-answers", title: t("report.answers"), part: data ? <ReportAnswers data={data} compared={compared} /> : <Panel variant="plain" title={t("report.answers")}><p className="text-sm">{noData}</p></Panel> },
    { id: "report-questions", title: t("map.title"), part: <Questions siteId={siteId} map={map} topics={topics} t={t} /> },
    { id: "report-claims", title: t("report.wrong"), part: data && <ReportClaims data={data} timeZone={site.timeZone} /> },
    { id: "report-sources", title: t("analysis.sources"), part: data && <ReportSources data={data} compared={compared} /> },
    { id: "report-comparison", title: t("audit.compare.title"), part: comparison },
    { id: "report-plan", title: t("report.plan"), part: <Plan siteId={siteId} tasks={tasks} scored={scored} timeZone={site.timeZone} t={t} format={format} /> },
    { id: "report-not-checked", title: t("report.notChecked"), part: (
      <NotChecked scored={scored} data={data} connected={connected} read={read} confirmed={confirmed} timeZone={site.timeZone} format={format} t={t}>
        <DoneList rows={done} isCycle={isCycle} timeZone={site.timeZone} t={t} format={format} />
      </NotChecked>
    ) },
    { id: "report-method", title: t("report.method"), part: <Method data={data} isCycle={isCycle} questions={zero.questions} timeZone={site.timeZone} t={t} format={format} /> },
  ];
  const shown = parts.filter(({ part }) => part);
  return (
    <article className="grid w-full max-w-work min-w-0 gap-10 print:gap-6" data-testid="report">
      <header className="grid min-w-0 gap-5">
        <div className="grid gap-1">
          <h1 className="text-2xl font-medium">{title}</h1>
          <p className="text-sm [overflow-wrap:anywhere]">{site.brand ? `${site.brand}, ${site.address}` : site.address}</p>
          <p className="text-xs text-muted-foreground">{t(isCycle ? "report.cycle.date" : "report.date")}: {day}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintButton />
          {/* The brief is written from point zero. */}
          {!isCycle && <a href={`/api/sites/${siteId}/runs/${runId}/brief`} download className={buttonVariants({ variant: "secondary" })}>{t("report.brief")}</a>}
          {back}
        </div>
        {zero.status === "partial" && <p className="max-w-[56ch] text-sm" data-testid="partial">{t("report.partial")}</p>}
      </header>
      <FirstPage data={data} scored={scored} compared={compared} against={from && format.dateTime(from.at, { day: "numeric", month: "short", year: "numeric", timeZone: site.timeZone })} t={t} format={format} />
      <Facts
        items={[
          { key: "market", label: t("report.market"), value: place.country ? [place.city, regions.of(place.country) ?? place.country].filter(Boolean).join(", ") : noData },
          { key: "language", label: t("report.language"), value: language ? (languages.of(language) ?? language) : noData },
          { key: "questions", label: t("report.questions"), value: format.number(zero.questions) },
          { key: "platforms", label: t("report.platforms"), value: asked.length ? asked.map(({ platform }) => t(`answers.platform.${platform}`)).join("; ") : noData, wide: true },
        ]}
      />
      <nav aria-label={t("report.contents")} className="print:hidden">
        <Panel variant="plain" title={t("report.contents")} data-testid="report-contents">
          <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
            {shown.map(({ id, title }) => title && <li key={id}><a href={`#${id}`} className="inline-flex min-h-6 items-center underline underline-offset-4">{title}</a></li>)}
          </ul>
        </Panel>
      </nav>
      {shown.map(({ id, title, part }) => (title ? <div key={id} id={id} className="min-w-0 scroll-mt-20">{part}</div> : <Fragment key={id}>{part}</Fragment>))}
    </article>
  );
}

/** What gave a stage its points: a flaw that was confirmed, then one that is still a guess, or how many checks found nothing. */
function evidenceOf({ decided }: StagePoints, language: string | null, t: T, format: Format): string | null {
  const wrong = (["wrong", "maybe"] as const).map((sort) => decided.filter(({ state }) => state === sort)).find((of) => of.length)?.map((one) => ({ one, detail: detailsIn(one, { t, format, language })[0] }));
  const good = decided.filter(({ state }) => state === "good");
  const { one, detail } = wrong?.find(({ detail }) => detail) ?? wrong?.[0] ?? {};
  if (!one) return good.length ? t("report.evidenceGood", { count: good.length, name: codeName(good[0].code, t) }) : null;
  const value = detail && (Array.isArray(detail.value) ? detail.value[0] : detail.value);
  return t("report.evidence", { label: t(`tasks.evidence.${one.state === "wrong" && one.rawId ? "confirmed" : "hypothesis"}`), what: [codeName(one.code, t), detail && `${detail.label}: ${value}`].filter(Boolean).join(", ") });
}

function Score({ scored, day, recounted, language, t, format }: { scored: Scored | null; day: string; recounted: string | null; language: string | null; t: T; format: Format }) {
  return (
    <Panel variant="plain" title={t("report.score")} data-testid="report-score">
      {!scored ? <p className="text-sm">{t("report.noScore")}</p> : (
        <div className="grid gap-6">
          <Figure size="lg" label={t("metrics.site_score.name")} value={scored.score === null ? null : format.number(scored.score)} note={scored.score === null ? t("score.noPoints", { stages: format.list(scored.stages.filter(({ points }) => points === null).map(({ stage }) => t(`score.stage.${stage}`))), when: day }) : t("score.unit", { when: day })} />
          {recounted && <p className="max-w-[56ch] text-sm">{t("score.recounted", { when: recounted })}</p>}
          <StageProfile
            label={t("score.stages")}
            steps={scored.stages.map((one) => {
              const step = stepOf(one, false, t, format);
              const evidence = evidenceOf(one, language, t, format);
              return { ...step, reason: <>{step.reason}{evidence && <span className="block pt-1">{evidence}</span>}</> };
            })}
            stopsAt={stopOf(scored.stages)}
          />
          {scored.gate.length > 0 && <p className="max-w-[56ch] text-xs text-muted-foreground">{t("score.gap", { list: format.list(missingOf(scored.gate, t)) })}</p>}
        </div>
      )}
    </Panel>
  );
}

const GATE = { good: "success", wrong: "danger", maybe: "warning", access: "neutral", unknown: "neutral", note: "neutral" } as const;
/** Whether the website is in the search engines, as this measurement found it: without that nothing else counts. */
function Gate({ scored, t }: { scored: Scored; t: T }) {
  const stage = scored.stages.find((one) => one.stage === 1);
  if (!stage) return null;
  const rows = [...stage.decided.map(({ code, state }) => ({ code, state })), ...stage.unread.filter((code) => code && !stage.decided.some((one) => one.code === code)).map((code) => ({ code, state: "unknown" as const }))];
  return (
    <Panel variant="plain" title={t("report.cycle.gate")} data-testid="report-gate">
      {!rows.length ? <p className="text-sm">{t("audit.noData")}</p> : (
        <ul className="grid max-w-2xl text-sm">
          {rows.map(({ code, state }) => <li key={code} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border py-2">{codeName(code, t)}<Badge variant={GATE[state]}>{t(`audit.state.${state}`)}</Badge></li>)}
        </ul>
      )}
    </Panel>
  );
}

/** Each question of customers that this run held against the pages or put to the assistants. */
function Questions({ siteId, map, topics, t }: { siteId: string; map: Awaited<ReturnType<typeof mapOf>>; topics: MapTopic[]; t: T }) {
  const rows = !map ? [] : inOrder(onMap(topics, map.asked).filter(({ id }) => map.answered.has(id) || map.asked.has(id)).map((topic) => ({ ...topic, state: (!topic.aside && map.answered.get(topic.id)?.state) || null, asked: map.asked.get(topic.id) ?? null })));
  return (
    <Panel variant="plain" title={t("map.title")} description={t("report.mapHelp")} data-testid="report-map">
      {!rows.length ? <p className="text-sm">{t("report.noMap")}</p> : (
        <Table aria-label={t("map.title")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("analysis.question")}</TableHead>
              <TableHead scope="col" className="whitespace-normal">{t("map.website")}</TableHead>
              <TableHead scope="col" className="whitespace-normal">{t("report.ours")}</TableHead>
              <TableHead scope="col" className="whitespace-normal">{t("report.citedInstead")}</TableHead>
              <TableHead scope="col">{t("map.task")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((one) => {
              const task = map!.tasks.get(one.id);
              const [other] = one.asked?.instead ?? [];
              return (
                <TableRow key={one.id}>
                  <TableHead scope="row" className="h-auto min-w-40 py-2 print:min-w-0 align-top font-normal whitespace-normal text-foreground [overflow-wrap:anywhere]"><span lang={map!.about.language ?? undefined}>{one.question}</span></TableHead>
                  <TableCell className="h-auto py-2 align-top whitespace-normal"><Badge variant={one.state ? MARK[one.state] : "neutral"}>{websiteText(one, t)}</Badge></TableCell>
                  <TableCell className="h-auto py-2 align-top whitespace-normal">{oursText(one, t)}</TableCell>
                  <TableCell className="h-auto min-w-40 py-2 align-top whitespace-normal [overflow-wrap:anywhere]">{!one.asked ? t("map.notMeasured") : !one.asked.answers.length ? t("audit.noData") : other ? `${other.host}: ${t("audit.of", { count: other.answers, all: one.asked.answers.length })}` : t("audit.nothing")}</TableCell>
                  <TableCell className="h-auto py-2 align-top">{task && task.state !== "dismissed" ? <Link href={taskPath(siteId, task.id)} className="inline-flex min-h-6 items-center underline underline-offset-4">{t(`tasks.state.${task.state}`)}<span className="sr-only">: {one.question}</span></Link> : t("audit.nothing")}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

function Plan({ siteId, tasks, scored, timeZone, t, format }: { siteId: string; tasks: TaskRow[]; scored: Scored | null; timeZone: string; t: T; format: Format }) {
  const plan = scored && horizonsOf(tasks, scored);
  return (
    <Panel variant="plain" title={t("report.plan")} description={t("report.planHelp")} className="break-before-page" data-testid="report-plan">
      {!plan ? <p className="text-sm">{t("report.noScore")}</p> : (
        <div className="grid gap-8">
          {HORIZONS.map((horizon) => (
            <section key={horizon}>
              <h3 className="pb-1 text-sm font-medium">{t(`report.horizon.${horizon}`)}</h3>
              {!plan[horizon].length ? <p className="text-sm text-text-secondary">{t("report.horizonEmpty")}</p> : (
                <ol>
                  {groupsOf(plan[horizon].map(({ task }) => task)).map((group) => <PlanGroup key={group.key} siteId={siteId} group={group} waits={new Map(plan[horizon].map(({ task, waits }) => [task.id, waits]))} timeZone={timeZone} t={t} format={format} />)}
                </ol>
              )}
            </section>
          ))}
        </div>
      )}
    </Panel>
  );
}

/** Tasks of one kind under one name, with every place. What is true of all of them is said once. */
function PlanGroup({ siteId, group, waits, timeZone, t, format }: { siteId: string; group: TaskGroup<TaskRow>; waits: Map<string, Waits>; timeZone: string; t: T; format: Format }) {
  const { tasks } = group;
  const isOne = tasks.length === 1;
  const evidenceIn = ({ reasons }: TaskRow) => {
    const reason = reasons.find(({ evidence }) => evidence === "confirmed") ?? reasons[0];
    return reason ? t("report.evidence", { label: t(`tasks.evidence.${reason.evidence}`), what: `${foundName(reason, t)}, ${format.dateTime(new Date(reason.measuredAt), { dateStyle: "medium", timeZone })}` }) : "";
  };
  const workOf = (task: TaskRow) => [t(`report.phase.${task.phase}`), t(`tasks.effort.${task.effort}`), t(`tasks.owner.${task.owner}`)].join(", ");
  const waitsOf = ({ id }: TaskRow) => (waits.get(id) ? t(`report.waits.${waits.get(id)!}`) : "");
  const isShared = (of: (task: TaskRow) => string) => tasks.every((task) => of(task) === of(tasks[0]));
  const evidence = (of: TaskRow) => <p className="text-text-secondary empty:hidden">{evidenceIn(of)}</p>;
  const small = (says: string) => <p className="text-xs text-muted-foreground empty:hidden">{says}</p>;
  const badge = ({ state }: TaskRow) => <Badge variant={STATE[state]}>{t(`tasks.state.${state}`)}</Badge>;
  const [evidenceShared, workShared, waitsShared] = [isShared(evidenceIn), isShared(workOf), isShared(waitsOf)];
  return (
    <li className={cn("grid gap-1 border-b border-border py-3 text-sm [overflow-wrap:anywhere]", isOne && "break-inside-avoid")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {isOne ? <><Link href={taskPath(siteId, tasks[0].id)} className="font-medium underline-offset-4 hover:underline focus-visible:underline">{titleOf(group, t)}</Link>{badge(tasks[0])}</> : <><h4 className="font-medium">{titleOf(group, t, true)}</h4><span className="text-text-secondary">{t(`tasks.group.${group.unit}`, { count: tasks.length })}</span></>}
      </div>
      {isOne && <p>{placeName(tasks[0], t)}</p>}
      {evidenceShared && evidence(tasks[0])}
      {workShared && small(workOf(tasks[0]))}
      {waitsShared && small(waitsOf(tasks[0]))}
      {!isOne && (
        <ul className="grid gap-x-8 pt-1 @2xl/main:grid-cols-2">
          {tasks.map((task) => (
            <li key={task.id} className="grid content-start break-inside-avoid py-1">
              <div className="flex items-start justify-between gap-x-3">
                <Link href={taskPath(siteId, task.id)} className="min-h-6 min-w-0 underline-offset-4 hover:underline focus-visible:underline">{placeName(task, t)}</Link>
                {badge(task)}
              </div>
              {!evidenceShared && evidence(task)}
              {!workShared && small(workOf(task))}
              {!waitsShared && small(waitsOf(task))}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Never empty: some things can only be seen by somebody who was let in. */
function NotChecked({ scored, data, connected, read, confirmed, timeZone, format, t, children }: { timeZone: string; format: Format; confirmed: { setting: PanelSetting; at: Date }[]; scored: Scored | null; data: Analysis | null; connected: SourceKind[]; read: SourceKind[]; t: T; children: ReactNode }) {
  const { isScored, stages, gaps, checks, bing, accesses, unread, apart, panels, byHand } = notCheckedOf({ scored, platforms: data?.measured.platforms ?? [], answers: data?.report.answers ?? [], connected, read, confirmed });
  const unseen = [
    { title: t("report.unscored"), rows: !isScored ? [t("report.nothingScored")] : stages.map((stage) => t("report.stageOf", { stage, name: t(`score.stage.${stage}`) })) },
    { title: t("report.gaps"), rows: data ? gaps.map((one) => gapText(one, t)) : [t("report.nobodyAsked")] },
    { title: t("report.unread"), rows: checks.map((code) => `${codeName(code, t)}${code === "bing_current" && bing ? `. ${t(`report.bing.${bing}`)}` : ""}`) },
    { title: t("report.notRead"), rows: unread.map((key) => t("report.connectedUnread", { name: t(`report.access.${key}.name`) })) },
    { title: t("report.readApartTitle"), rows: apart.map((key) => t("report.readApart", { name: t(`report.access.${key}.name`) })) },
  ];
  return (
    <Panel variant="plain" title={t("report.notChecked")} description={t("audit.notCheckedHelp")} data-testid="report-not-checked">
      <div className="grid gap-6 text-sm">
        {unseen.filter(({ rows }) => rows.length).map(({ title, rows }) => (
          <section key={title} className="grid gap-2">
            <h3 className="font-medium">{title}</h3>
            <ul className="grid list-disc gap-1 pl-5 marker:text-muted-foreground">{rows.map((one) => <li key={one}>{one}</li>)}</ul>
          </section>
        ))}
        {panels.length > 0 && (
          <section className="grid gap-2 break-inside-avoid">
            <h3 className="font-medium">{t("report.panelsTitle")}</h3>
            <Facts items={panels.map((key) => ({ key, label: t(`panels.settings.${key}.name`), value: t("report.panelShould", { what: t(`panels.settings.${key}.what`) }) }))} />
          </section>
        )}
        {byHand.length > 0 && (
          <section className="grid gap-2 break-inside-avoid">
            <h3 className="font-medium">{t("report.byHandTitle")}</h3>
            <Facts items={byHand.map(({ setting, at }) => ({ key: setting, label: t(`panels.settings.${setting}.name`), value: t("report.byHand", { when: format.dateTime(at, { dateStyle: "long", timeZone }) }) }))} />
          </section>
        )}
        <section className="grid gap-2 break-inside-avoid">
          <h3 className="font-medium">{t("report.accessTitle")}</h3>
          <Facts items={accesses.map((key) => ({ key, label: t(`report.access.${key}.name`), value: t(`report.access.${key}.what`) }))} />
        </section>
        {children}
      </div>
    </Panel>
  );
}

/** Only what each maker documents of its own product. What it says of an API or of a plan for companies is not said of the app. */
const ENGINES = ["chatgpt", "google", "gemini", "claude", "perplexity", "copilot"] as const;

function Method({ data, isCycle, questions, timeZone, t, format }: { data: Analysis | null; isCycle: boolean; questions: number; timeZone: string; t: T; format: Format }) {
  const chosen = data?.report.chosen;
  const read = chosen ? chosen.read - chosen.failed : 0;
  const isDone = (key: string) => !!data?.measured.steps.some((one) => one.key === key && one.status === "done");
  const platforms = data?.measured.platforms ?? [];
  // Only what came back is said to have been collected.
  const collected = [platforms.some(({ valid }) => valid) && "answers", isDone("read_google") && "results", isDone("crawl_site") && "walk"].filter((one) => one !== false);
  // Point zero nobody could read speaks through a later reading, which compared it with the website of its own day.
  const readLater = data && !data.report.isOwn && chosen && read ? format.dateTime(data.report.readAgain ?? new Date(chosen.at), { dateStyle: "long", timeZone }) : null;
  const limits = ["once", "place", "databases", isDone("probe_site") && "bots", read > 0 && "model"].filter((one) => one !== false);
  return (
    <Panel variant="plain" title={t("report.method")} data-testid="report-method">
      <div className="grid gap-8 text-sm">
        <section className="grid max-w-[56ch] gap-2">
          <h3 className="font-medium">{t("report.how")}</h3>
          <p>{collected.length ? t("report.tools", { list: format.list(collected.map((one) => t(`report.tool.${one}`))) }) : t("report.noTools")}{isDone("reread_site") && ` ${t("report.reread")}`}</p>
          <p>{t("report.repeated", { count: questions })}{platforms.some(({ platform, plan }) => platform.endsWith("_memory") && plan?.state === "ready") && ` ${t("report.fromMemory")}`} {data && t("report.cameBack")}</p>
          <p>{chosen && read ? t("report.reader", { done: read, total: chosen.valid, model: chosen.version.model, version: chosen.version.promptVersion }) : t("report.noReader")}{readLater && ` ${t(data?.report.readAgain ? "report.readAgain" : isCycle ? "report.cycle.readLater" : "report.readLater", { when: readLater })}`}</p>
        </section>
        {data && <ReportPlatforms data={data} />}
        <section className="grid max-w-[56ch] gap-2" data-testid="engines">
          <h3 className="font-medium">{t("report.engines")}</h3>
          <p>{t("report.enginesHelp")}</p>
          <ul className="grid list-disc gap-2 pl-5 marker:text-muted-foreground">{ENGINES.map((one) => <li key={one}>{t(`report.engine.${one}`)}</li>)}</ul>
        </section>
        <section className="grid max-w-[56ch] gap-2">
          <h3 className="font-medium">{t("report.limits")}</h3>
          <ul className="grid list-disc gap-2 pl-5 marker:text-muted-foreground">{limits.map((one) => <li key={one}>{t(`report.limit.${one}`)}</li>)}</ul>
        </section>
      </div>
    </Panel>
  );
}
