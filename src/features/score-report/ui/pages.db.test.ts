import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { run, runScore, site, task, taskDecision } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { NextPanel } from "./next-panel";
import { nextTask, SiteResult } from "./site-result";
import { TaskPage } from "./task-page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
// The real one draws into the page of a browser.
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ children }: { children: ReactNode }) => createElement("dialog", null, children) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const shown = (page: ReactNode) => renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
async function measured(siteId: string, minutesAgo: number, { isScored = true, kind = "trial" as "trial" | "point_zero" } = {}) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", createdAt: new Date(Date.now() - minutesAgo * 60_000) }).returning();
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: 3, verdict: "works", decided: [], missing: [], unread: [] }));
  if (isScored) await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: 1, score: 100, stages, gate: [], inputs: {} });
  return runId;
}
const work = async (siteId: string, more: Partial<typeof task.$inferInsert>) => (await db.insert(task).values({ siteId, matter: "title", place: `/${crypto.randomUUID()}`, stage: 3, strength: "medium", impact: 2, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons: [], ...more }).returning())[0].id;

it("[E.4] a task that is done, dismissed or gone says what to do next, and an open one does not", async () => {
  const { id: siteId } = await newSite("example.com");
  const page = async (more: Partial<typeof task.$inferInsert>) => shown(await TaskPage({ siteId, taskId: await work(siteId, more), nextStep: "what comes next" }));
  for (const more of [{ state: "done", doneHow: "seen", doneAt: new Date() }, { state: "dismissed" }, { goneAt: new Date() }] as const) expect(await page(more)).toContain("what comes next");
  expect(await page({})).not.toContain("what comes next");
});

it("[E.9] a scored site without a task has nothing to do now; before the first score nobody knows", async () => {
  const { id: siteId } = await newSite("example.com");
  expect(await nextTask(siteId)).toBeNull();
  await measured(siteId, 9);
  expect(await nextTask(siteId)).toBeNull();
  await measured(siteId, 5, { kind: "point_zero" });
  expect(await nextTask(siteId)).toBe("nothing");
  await work(siteId, {});
  expect(await nextTask(siteId)).toMatchObject({ number: 1, of: 1 });
});

it("[E.1] says behind the score of every run that scores are compared later, and of a run without a score that it has none", async () => {
  const { id: siteId } = await newSite("example.com");
  for (const minutes of [9, 5]) {
    await measured(siteId, minutes);
    expect(shown(await SiteResult({ id: siteId, search: { figure: "site_score" } }))).toContain("Comparing scores over time comes in a later version.");
  }
  await measured(siteId, 1, { isScored: false });
  const html = shown(await SiteResult({ id: siteId, search: {} }));
  expect(html).toContain("ended without a score");
  expect(html).not.toContain("by itself");
});

it("[U.2] a withdrawn task says why, and the result says when it was counted again and counts it", async () => {
  const { id: siteId } = await newSite("example.com");
  const runId = await measured(siteId, 9, { kind: "point_zero" });
  const result = async () => shown(await SiteResult({ id: siteId, search: {} }));
  const taskPage = async (taskId: string) => shown(await TaskPage({ siteId, taskId, nextStep: null }));
  const at = new Date();
  const id = await work(siteId, { goneAt: at, lastRunId: runId });
  await db.insert(taskDecision).values({ taskId: id, kind: "withdrawn", reason: "incomplete", at });
  // Another that left the ordinary way, and was withdrawn once before that.
  const other = await work(siteId, { goneAt: new Date() });
  await db.insert(taskDecision).values({ taskId: other, kind: "withdrawn", at: new Date(at.getTime() - 60_000) });
  expect(await taskPage(id)).toContain(`${en.tasks.withdrawn} ${en.tasks.withdrawnWhy.incomplete}`);
  // What it was based on is said to be past, and there is nothing to carry out.
  expect(await taskPage(id)).toContain(en.tasks.whyThen);
  expect(await taskPage(id)).not.toContain(`>${en.tasks.what}</h2>`);
  expect(await taskPage(id)).not.toContain(en.tasks.state.open);
  expect(await taskPage(other)).toContain(`>${en.tasks.what}</h2>`);
  expect(await taskPage(id)).toContain(`${en.tasks.kind.withdrawn}, ${en.tasks.app}`);
  expect(await taskPage(other)).toContain(en.tasks.gone);
  const [first] = await db.select().from(runScore).where(eq(runScore.runId, runId));
  await db.insert(runScore).values({ ...first, id: undefined, version: 2, rulesVersion: 3, at });
  const html = await result();
  expect(html).toContain("We changed how results are counted");
  expect(html).toContain(`href="/sites/${siteId}/tasks?list=closed"`);
  expect(html).toContain("Withdrawn tasks: 1");
  await db.delete(taskDecision).where(eq(taskDecision.taskId, id));
  expect(await result()).toContain("We changed how results are counted");
  expect(await result()).not.toContain("Withdrawn tasks");
  // A website whose result was never counted anew says nothing of it.
  const { id: fresh } = await newSite("example.pl");
  await measured(fresh, 9);
  expect(shown(await SiteResult({ id: fresh, search: {} }))).not.toContain("how results are counted");
});

it("[E.3] the panel gives the first task the one button, names the others, and counts what waits", async () => {
  const { id: siteId } = await newSite("example.com");
  const panel = async () => shown(await NextPanel({ siteId }));
  expect(await panel()).toBe("");
  const runId = await measured(siteId, 5, { kind: "point_zero" });
  expect(await panel()).toContain(en.score.empty);
  expect(await panel()).toContain(`href="/sites/${siteId}/data"`);
  expect(await panel()).not.toContain('data-slot="button"');
  const first = await work(siteId, { impact: 3, reasons: [{ code: "facts_old", stage: 1, details: { hits: 7, of: 18 }, evidence: "confirmed", tool: "answers", measuredAt: new Date().toISOString(), rawResponseId: null }] });
  for (let i = 0; i < 4; i++) await work(siteId, {});
  const html = await panel();
  expect(html).toContain(`Task 1 of 3: ${en.tasks.matter.title.title}`);
  expect(html).toContain("Outdated: 7 of 18 answers about the firm");
  expect(html.match(/Start with task/g)).toHaveLength(1);
  expect(html).toMatch(new RegExp(`href="/sites/${siteId}/tasks/${first}"[^>]*>Start with task 1<`));
  expect(html).toContain("Waiting in the queue: 2.");
  expect(html).not.toContain("On hold");
  // The website keeps bots out: the later stages wait, and the panel leads to them.
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: stage === 3 ? 0 : 3, verdict: "gap", decided: [], missing: [], unread: [] }));
  await db.update(runScore).set({ stages }).where(eq(runScore.runId, runId));
  await work(siteId, { stage: 4 });
  expect(await panel()).toMatch(/href="[^"]+\/tasks\?list=held"[^>]*>On hold: 1</);
});

it("each stage says its first flaw and how many more there are, opens its own evidence, and keeps the rest behind a press", async () => {
  const { id: siteId } = await newSite("example.com");
  const runId = await measured(siteId, 5);
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: 1, verdict: "partial", decided: [], missing: stage === 3 ? ["noindex", "sitemap_missing", "price_shown"] : [], unread: [] }));
  await db.update(runScore).set({ stages, gate: ["questions"] }).where(eq(runScore.runId, runId));
  const html = shown(await SiteResult({ id: siteId, search: { stage: "3" } }));
  const [profile, more] = html.split("</ol>");
  const { noindex, sitemap_missing } = en.audit.checks;
  expect(profile).toContain(`${noindex.name} (+2)`);
  expect(profile).not.toContain(sitemap_missing.name);
  expect(profile).toContain(`href="/sites/${siteId}?stage=5#evidence"`);
  expect(more).toContain(sitemap_missing.name);
  expect(more).toContain(en.report.gapHelp);
  expect(more).not.toContain("<details open");
  // The sheet of the score leaves the open stage open.
  expect(html).toContain(`href="/sites/${siteId}?stage=3&amp;figure=site_score"`);
});
