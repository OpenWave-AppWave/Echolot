import { and, eq } from "drizzle-orm";
import { analysisOf } from "@/features/answers/server";
import { judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { registerFor } from "../disputes";
import { doneOf } from "../done-read";
import { notCheckedOf } from "../not-checked";
import { confirmedPanels, connectedSources, plannedTasks, pointZeroOf, readSources, scoredRun, type TaskRow } from "../read";
import { briefOf, textOf, type Words } from "./brief";
import { commonParts, contentMarkdown, contentOf, ownParts } from "./content";
import type { BriefData, BriefDeps } from "./data";
import { topicsOf } from "./material";
import { sorted } from "./stated";

/** The brief of the answer that one task asks for, for the screen and to copy; null when its question is not there any more. */
export async function contentFor(siteId: string, task: TaskRow, deps: Pick<BriefDeps, "registerOf" | "contradictions">, { t, format, locale }: Words) {
  const [[topic], [about]] = await Promise.all([topicsOf(siteId, [task]), db.select({ services: site.services, city: site.city, language: site.language, timeZone: site.timeZone }).from(site).where(eq(site.id, siteId))]);
  if (!topic || !about) return null;
  const register = await registerFor(siteId, deps);
  const words = { t, format, text: textOf(locale), day: (date: Date) => format.dateTime(date, { dateStyle: "long", timeZone: about.timeZone }) };
  const content = contentOf(topic, { stated: sorted(register).stated, register: register.facts, site: about });
  return { question: topic.question, parts: [...ownParts(content, { ...words, mark: (text) => text }), ...commonParts(words, content.where.kind === "new")], markdown: contentMarkdown(content, words) };
}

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
  const [{ judged }, done, topics] = await Promise.all([judgedRun(siteId, runId, scored?.businessType ?? about.businessType), doneOf(siteId, zero, disagreements === null ? null : register, today), topicsOf(siteId, tasks)]);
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
    topics,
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
