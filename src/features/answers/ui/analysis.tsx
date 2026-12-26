import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { SectionTabs } from "@/components/section-tabs";
import { withoutQueryValues } from "@/platform/db/client";
import { reasonText } from "@/platform/providers/reasons";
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
/** What each view is given. `here`: its own address. */
export type Shown = { data: Data; id: string; search: Search; here: string; /** The day of the measurement, in words. */ measuredAt: string; timeZone: string; language: string; t: T; format: Format };

/** The three questions about the answers, each under an address of its own. */
const VIEWS = { recommended: "", said: "/said", cited: "/cited" } as const;
export type View = keyof typeof VIEWS;

/** What the assistants say about the firm. Every view has the same head: what was measured, what was read of it and what to do next. */
export async function Analysis({ id, view, search, nextStep, corrected }: { id: string; view: View; search: Search; nextStep: ReactNode; corrected: Corrected }) {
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
      </div>
    );
  const { timeZone } = site;
  const { measured, report: { chosen, answers, us }, steps, works } = data;
  const held = works && steps.some(({ status }) => status === "waiting");
  // Not while something runs: the page is drawn again with every result, and each of these goes through all the answers once more.
  const isStill = measured.run.kind === "point_zero" && !works;
  const [zero, standing] = await withoutQueryValues(Promise.all([isStill && view === "recommended" ? zeroVersions(id, measured.run.id) : null, isStill ? zeroStanding(id) : null]));
  const measuredAt = format.dateTime(measured.run.createdAt, { dateStyle: "long", timeZone });
  const shown: Shown = { data, id, search, here: address(view), measuredAt, timeZone, language: site.language ?? "und", t, format };
  return (
    <div className="grid w-full max-w-work min-w-0 gap-10">
      {tabs}
      {nextStep}
      <div className="grid justify-items-start gap-2">
        <h2 className="text-base font-medium first-letter:uppercase">{t("answers.run", { kind: t(`runs.kinds.${measured.run.kind}`), when: measuredAt })}</h2>
        <Read data={data} t={t} />
        {held ? <p className="max-w-2xl text-sm">{t("answers.held")}</p> : works && <div className="w-full"><RunProgress steps={steps} starting={t("answers.starting")} expect={t("answers.expect")} /></div>}
        {!works && answers.length > 0 && standing?.state !== "due" && <ReadAnswers siteId={id} again={!!chosen} estimate={<ReadingEstimate siteId={id} kind="analysis" />} />}
        {(standing?.state === "due" || standing?.state === "partial") && <ReadZero siteId={id} zero={measured.run} standing={standing} />}
      </div>
      {isRead(data) && (view === "recommended" ? <Recommended {...shown} zero={zero} /> : view === "said" ? <Claims {...shown} /> : <Sources {...shown} corrected={corrected} />)}
      {view === "cited" && <Database mentions={data.mentions} country={new Intl.DisplayNames(locale, { type: "region" }).of(us.country) ?? us.country} t={t} format={format} timeZone={timeZone} />}
    </div>
  );
}

/** Which model read how many of the answers, and what is not read: a figure counts only the read ones. */
function Read({ data: { report: { chosen, answers }, domains }, t }: { data: Data; t: T }) {
  if (!answers.length) return <p className="max-w-2xl text-sm">{t("analysis.noAnswers")}</p>;
  if (!chosen) return <p className="max-w-2xl text-sm">{t("analysis.notReadAll")}</p>;
  const { version, read, failed, valid } = chosen;
  const problems = [...new Set(answers.flatMap(({ problem }) => (problem ? [reasonText(t, problem)] : [])))];
  return (
    <div className="grid max-w-2xl gap-1 text-sm" data-testid="read">
      <p>{t("analysis.readOf", { done: read - failed, total: valid })} {failed > 0 && t("analysis.readFailed", { count: failed, reasons: problems.join("; ") })} {valid > read && t("analysis.readMissing", { count: valid - read })}</p>
      <p className="text-text-secondary">{t("analysis.readBy", { model: version.model, version: version.promptVersion })} {domains.untyped > 0 ? t("analysis.domainsUntyped", { count: domains.untyped }) : t("analysis.domainsTyped")}</p>
      <p className="text-text-secondary">{t("analysis.noReference")}</p>
    </div>
  );
}
