import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { SectionTabs } from "@/components/section-tabs";
import { StatusLine } from "@/components/status-line";
import type { Compared } from "@/lib/comparison";
import { withoutQueryValues } from "@/platform/db/client";
import { comparedRuns } from "@/platform/db/measured-runs";
import { reasonText } from "@/platform/providers/reasons";
import { AT_LIMIT, LIMIT_RAISED } from "@/platform/runs/steps";
import { Conclusion, WhereFrom } from "@/platform/shell/calm";
import { RunProgress } from "@/platform/shell/run-progress";
import { compare } from "../analysis/compare";
import { type Analysis as Data, zeroVersions } from "../analysis/page";
import { zeroStanding } from "../analysis/zero";
import { siteNow } from "../reports";
import { ClaimNotes, Claims } from "./claims";
import { type Corrected, ReadAnswers } from "./corrections";
import { ReadingEstimate } from "./estimate";
import { analysisNow, isRead } from "./now";
import { WhyZeroWaits } from "./read-zero";
import { Recommended, RecommendedNotes, ZeroVersions } from "./recommended";
import { Database, SourceNotes, Sources } from "./sources";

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
export type Shown = {
  data: Data; id: string; search: Search; here: string;
  /** What is under way; null once it ended. */ phase: Phase;
  /** What stands right under the conclusion: which measurement it is from, and what a person has to know about it. */ under: ReactNode;
  /** What comes next on the way of the site: it stands after what the view shows. */ next: ReactNode;
  /** This measurement held against point zero. Null: nothing is before it. */ against: Compared | null;
  /** The day of the measurement, in words. */ measuredAt: string;
  timeZone: string; language: string; t: T; format: Format;
};

/** The three questions about the answers, each under an address of its own. */
const VIEWS = { recommended: "", said: "/said", cited: "/cited" } as const;
export type View = keyof typeof VIEWS;

/** What explains the numbers of a view, in the one closed block at its end. */
const NOTES = { recommended: RecommendedNotes, said: ClaimNotes, cited: SourceNotes };

/** What the assistants say about the firm. Every view says its conclusion first and ends with what was measured and how it was read, closed. `children`: what belongs to the view and stands before that end. */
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
  const [zero, standing, against] = await withoutQueryValues(Promise.all([!works && measured.run.kind === "point_zero" && view === "recommended" ? zeroVersions(id, measured.run.id) : null, works ? null : zeroStanding(id), works || view === "cited" ? null : againstZero(id, measured.run.id)]));
  const measuredAt = format.dateTime(measured.run.createdAt, { dateStyle: "long", timeZone });
  const run = t("answers.run", { kind: t(`runs.kinds.${measured.run.kind}`), when: measuredAt });
  const phase = phaseOf(data);
  const canRead = !works && answers.length > 0 && standing?.state !== "due";
  const { read = 0, failed = 0, valid = answers.length } = chosen ?? {};
  const unread = chosen ? valid - (read - failed) : 0;
  const reader = canRead && <ReadAnswers siteId={id} again={!!chosen} estimate={<ReadingEstimate siteId={id} kind="analysis" />} />;
  const isWaiting = standing?.state === "due" || standing?.state === "partial";
  // What is missing is said at once with its way out; what waits for point zero has a button of its own there.
  const isOnTop = !works && unread > 0 && !isWaiting;
  const under = (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground first-letter:uppercase" data-testid="freshness">{run}</p>
      {held ? <StatusLine tone="stale" items={[t("answers.held")]} /> : works && <div className="max-w-100 pt-2"><RunProgress steps={steps} starting={t("answers.starting")} expect={t("answers.expect")} /></div>}
      {!works && (unread > 0 || isWaiting) && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3" data-testid="notices">
          <StatusLine tone="stale" items={[unread > 0 && t("analysis.unreadLine", { count: unread }), isWaiting && <span data-testid="zero-waits">{t(`analysis.zero.${standing.state === "due" ? "due" : "partial"}`)}</span>]} />
          {isOnTop && reader}
          {isWaiting && <ReadAnswers siteId={id} zero estimate={<ReadingEstimate siteId={id} kind="analysis" zero />} />}
        </div>
      )}
    </div>
  );
  const shown: Shown = { data, id, search, here: address(view), phase, under, next: nextStep, against, measuredAt, timeZone, language: site.language ?? "und", t, format };
  const isCounted = isRead(data);
  const Notes = NOTES[view];
  return (
    <div className="grid w-full min-w-0 grid-cols-1 gap-10">
      {tabs}
      {isCounted ? (view === "recommended" ? <Recommended {...shown} /> : view === "said" ? <Claims {...shown} /> : <Sources {...shown} corrected={corrected} />) : (
        <>
          <div className="grid justify-items-start gap-3">
            <Conclusion>{phase ? t(`score.conclusion.${phase}`) : t(answers.length ? "analysis.notReadAll" : "analysis.noAnswers")}</Conclusion>
            <div className="w-full">{under}</div>
            {!isOnTop && reader}
          </div>
          {nextStep}
        </>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-4">
        {view === "cited" && <Database mentions={data.mentions} country={new Intl.DisplayNames(locale, { type: "region" }).of(us.country) ?? us.country} t={t} format={format} timeZone={timeZone} />}
        {children}
        <div data-testid="read">
          <WhereFrom>
            <p className="first-letter:uppercase">{t("analysis.head.line", { run, done: read - failed, total: valid })}</p>
            {isCounted && <Notes {...shown} />}
            {isWaiting && <WhyZeroWaits siteId={id} standing={standing} />}
            {chosen && <How data={data} version={chosen.version} failed={failed} t={t} />}
            {zero && <ZeroVersions zero={zero} timeZone={timeZone} t={t} format={format} />}
            {isCounted && !isOnTop && reader && <div className="pt-1">{reader}</div>}
          </WhereFrom>
        </div>
      </div>
    </div>
  );
}

/** This measurement against point zero. Null: it is point zero itself, or a trial, which is held against nothing. */
async function againstZero(siteId: string, runId: string) {
  const runs = await comparedRuns(siteId);
  return runs?.newest?.id === runId ? compare(siteId, runs.zero.id, runId) : null;
}

/** Which model read the answers, by which instructions, and why some of them are not read. */
function How({ data: { report: { answers }, domains }, version, failed, t }: { data: Data; version: { model: string; promptVersion: number }; failed: number; t: T }) {
  const problems = [...new Set(answers.flatMap(({ problem }) => (problem ? [reasonText(t, problem)] : [])))];
  return (
    <>
      <p>{t("analysis.readBy", { model: version.model, version: version.promptVersion })} {domains.untyped > 0 ? t("analysis.domainsUntyped", { count: domains.untyped }) : t("analysis.domainsTyped")}</p>
      {failed > 0 && <p>{t("analysis.head.failed", { count: failed })} {problems.length > 0 && t("analysis.head.reasons", { reasons: problems.join("; ") })}</p>}
    </>
  );
}
