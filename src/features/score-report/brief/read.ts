import { and, eq } from "drizzle-orm";
import { analysisOf } from "@/features/answers/server";
import { judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { registerFor } from "../disputes";
import { doneOf } from "../done-read";
import { notCheckedOf } from "../not-checked";
import { confirmedPanels, connectedSources, plannedTasks, pointZeroOf, readSources, scoredRun } from "../read";
import { briefOf, type Words } from "./brief";
import type { BriefData, BriefDeps } from "./data";

/** Everything the brief says. Figures come from point zero alone; facts and tasks are as they are now. Null: not an ended point zero of this site. */
export async function briefData(siteId: string, runId: string, { openDisagreements, ...sites }: BriefDeps, today = new Date()): Promise<BriefData | null> {
  const zero = await pointZeroOf(siteId, runId);
  if (!zero || (zero.status !== "done" && zero.status !== "partial")) return null;
  const [[about], register, disagreements, tasks, scored, analysis, connected, read, confirmed] = await Promise.all([
    db.select().from(site).where(and(eq(site.id, siteId))),
    registerFor(siteId, sites),
    openDisagreements(siteId),
    plannedTasks(siteId),
    scoredRun(siteId, runId),
    analysisOf(siteId, runId),
    connectedSources(siteId),
    readSources(siteId, zero.at),
    confirmedPanels(siteId),
  ]);
  if (!about) return null;
  const [{ judged }, done] = await Promise.all([judgedRun(siteId, runId, scored?.businessType ?? about.businessType), doneOf(siteId, zero, disagreements === null ? null : register, today)]);
  const answers = analysis?.report.answers ?? [];
  const cited = new Set([...answers.flatMap(({ rivals }) => rivals), ...(analysis?.report.us.rivals.filter(({ name }) => analysis.domains.all.some(({ rival }) => rival === name)).map(({ id }) => id) ?? [])]);
  const chosen = analysis?.report.chosen;
  const readLater = chosen && !analysis.report.isOwn && chosen.read > chosen.failed ? (analysis.report.readAgain ?? new Date(chosen.at)) : null;
  const { host, basePath, displayUrl, brand, country, language, city, platform, services, timeZone } = about;
  return {
    site: { host, basePath, address: displayUrl, brand, country, language, city, platform, services, timeZone },
    zero,
    today,
    readLater,
    isReread: !!analysis?.report.readAgain,
    register,
    tasks,
    scored,
    access: judged.access?.checks ?? null,
    competitors: analysis?.report.rivals.length ? analysis.report.rivals.filter(({ id }) => cited.has(id)).map(({ name, host: at }) => ({ name, host: at })) : null,
    gaps: { ...notCheckedOf({ scored, platforms: analysis?.measured.platforms ?? [], answers, connected, read, confirmed }), isAsked: !!analysis },
    done,
  };
}

/** The brief as a file, with what its name is made of. */
export async function briefFor(siteId: string, runId: string, deps: BriefDeps, words: Words) {
  const data = await briefData(siteId, runId, deps);
  return data && { markdown: briefOf(data, words), host: data.site.host, day: data.zero.at.toISOString().slice(0, 10) };
}
