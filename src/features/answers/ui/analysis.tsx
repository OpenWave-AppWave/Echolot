import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { SectionTabs } from "@/components/section-tabs";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
import { AT_LIMIT, LIMIT_RAISED } from "@/platform/runs/steps";
import { Explain } from "@/platform/shell/explain";
import { RunProgress } from "@/platform/shell/run-progress";
import { type Analysis as Data, zeroVersions } from "../analysis/page";
import { zeroStanding } from "../analysis/zero";
import { siteNow } from "../reports";
import { Claims } from "./claims";
import { type Corrected, ReadAnswers } from "./corrections";
import { ReadingEstimate } from "./estimate";
import { analysisNow, isRead } from "./now";
import { ReadZero } from "./read-zero";
import { Recommended } from "./recommended";
import { Database, Sources } from "./sources";

export type T = Awaited<ReturnType<typeof getTranslations<never>>>;
export type Format = Awaited<ReturnType<typeof getFormatter>>;
type Search = Record<string, string | string[] | undefined>;
type Phase = "running" | "reading" | "stopped" | "waits" | null;
/** `stopped`: at the limit of the cost. `waits`: a tool waits for a person. A raised limit goes on by itself. */
function phaseOf({ works, status, steps, measured }: Data): Phase {
  if (!works) return null;
  const codes = status === "waiting" ? steps.flatMap((step) => (step.status === "waiting" && step.errorCode ? [step.errorCode] : [])) : [];
  if (codes.includes(AT_LIMIT)) return "stopped";
  return codes.some((code) => code !== LIMIT_RAISED) ? "waits" : measured.works ? "running" : "reading";
}
/** What each view is given. `here`: its own address. */
export type Shown = { data: Data; id: string; search: Search; here: string; /** What is under way; null once it ended. */ phase: Phase; /** The day of the measurement, in words. */ measuredAt: string; timeZone: string; language: string; t: T; format: Format };

/** The three questions about the answers, each under an address of its own. */
const VIEWS = { recommended: "", said: "/said", cited: "/cited" } as const;
export type View = keyof typeof VIEWS;

/** What the assistants say about the firm. Every view opens with its own conclusion and ends with what was measured and how it was read; above it stands only what a person has to know first. `children`: what belongs to the view and stands before that end. */
export async function Analysis({ id, view, search, nextStep, corrected, children }: { id: string; view: View; search: Search; nextStep: ReactNode; corrected: Corrected; children?: ReactNode }) {
  if (!z.uuid().safeParse(id).success) notFound();
  const [t, format, locale, site, data] = await Promise.all([getTranslations(), getFormatter(), getLocale(), siteNow(id), analysisNow(id)]);
  if (!site) notFound();
  const address = (of: View) => `/sites/${id}/ai${VIEWS[of]}`;
  const tabs = <SectionTabs label={t("site.tabs.ai")} tabs={(Object.keys(VIEWS) as View[]).map((of) => ({ href: address(of), label: t(`analysis.views.${of}`) }))} />;
  if (!data)
    return (
      <div className="grid w-full max-w-work min-w-0 gap-10">
        {tabs}
        {nextStep}
        <EmptyState title={t("analysis.emptyTitle")} description={t("analysis.emptyHelp")} />
        {children}
      </div>
    );
  const { timeZone } = site;
  const { measured, report: { chosen, answers, us }, steps, works } = data;
  const held = works && steps.some(({ status }) => status === "waiting");
  // Not while something runs: the page is drawn again with every result, and each of these goes through all the answers once more.
  const isStill = measured.run.kind === "point_zero" && !works;
  const [zero, standing] = await withoutQueryValues(Promise.all([isStill && view === "recommended" ? zeroVersions(id, measured.run.id) : null, isStill ? zeroStanding(id) : null]));
  const measuredAt = format.dateTime(measured.run.createdAt, { dateStyle: "long", timeZone });
  const phase = phaseOf(data);
  const shown: Shown = { data, id, search, here: address(view), phase, measuredAt, timeZone, language: site.language ?? "und", t, format };
  const canRead = !works && answers.length > 0 && standing?.state !== "due";
  const { read = 0, failed = 0, valid = answers.length } = chosen ?? {};
  const reader = canRead && <ReadAnswers siteId={id} again={!!chosen} estimate={<ReadingEstimate siteId={id} kind="analysis" />} />;
  const isWaiting = standing?.state === "due" || standing?.state === "partial";
  const isShort = !!chosen && (failed > 0 || valid > read);
  // What is missing stands at the top with its way out; what waits for point zero has a button of its own there.
  const isOnTop = isShort && !isWaiting;
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {tabs}
      {nextStep}
      {(works || isShort || isWaiting) && (
        <div className="grid justify-items-start gap-2 text-sm">
          {held ? <p>{t("answers.held")}</p> : works && <div className="w-full"><RunProgress steps={steps} starting={t("answers.starting")} expect={t("answers.expect")} /></div>}
          {failed > 0 && <p>{t("analysis.head.failed", { count: failed })}</p>}
          {chosen && valid > read && <p>{t("analysis.readMissing", { count: valid - read })}</p>}
          {isOnTop && reader}
          {isWaiting && <ReadZero siteId={id} zero={measured.run} standing={standing} />}
        </div>
      )}
      {isRead(data) ? (view === "recommended" ? <Recommended {...shown} zero={zero} /> : view === "said" ? <Claims {...shown} /> : <Sources {...shown} corrected={corrected} />) : (
        <div className="grid justify-items-start gap-4">
          <h2 className="max-w-4xl text-2xl font-medium text-balance" data-testid="conclusion">{phase ? t(`score.conclusion.${phase}`) : t(answers.length ? "analysis.notReadAll" : "analysis.noAnswers")}</h2>
          {!isOnTop && reader}
        </div>
      )}
      {view === "cited" && <Database mentions={data.mentions} country={new Intl.DisplayNames(locale, { type: "region" }).of(us.country) ?? us.country} t={t} format={format} timeZone={timeZone} />}
      {children}
      <div className="grid gap-1 text-xs text-muted-foreground" data-testid="read">
        <p className="first-letter:uppercase">{t("analysis.head.line", { run: t("answers.run", { kind: t(`runs.kinds.${measured.run.kind}`), when: measuredAt }), done: read - failed, total: valid })}</p>
        {chosen && <How data={data} version={chosen.version} t={t}>{isRead(data) && !isOnTop && reader}</How>}
      </div>
    </div>
  );
}

/** Which model read the answers, by which instructions, and why some of them are not read. `children`: the way to read them again. */
function How({ data: { report: { answers }, domains }, version, t, children }: { data: Data; version: { model: string; promptVersion: number }; t: T; children: ReactNode }) {
  const problems = [...new Set(answers.flatMap(({ problem }) => (problem ? [reasonText(t, problem)] : [])))];
  return (
    <Explain label={t("analysis.head.how")}>
      <p>{t("analysis.readBy", { model: version.model, version: version.promptVersion })} {domains.untyped > 0 ? t("analysis.domainsUntyped", { count: domains.untyped }) : t("analysis.domainsTyped")}</p>
      <p>{t("analysis.noReference")}</p>
      {problems.length > 0 && <p>{t("analysis.head.reasons", { reasons: problems.join("; ") })}</p>}
      {children && <div>{children}</div>}
    </Explain>
  );
}
