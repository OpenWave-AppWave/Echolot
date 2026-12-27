import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { RoundView } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { run, runScore, site, task } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { NextPanel } from "./next-panel";
import { nextTask, tasksOfNow } from "./site-result";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** What is seen at once, and what is closed. */
const parts = (html: string) => { const at = html.indexOf("<details"); return [html.slice(0, at), html.slice(at)]; };
const shown = (page: ReactNode) => renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
async function measured(siteId: string) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done" }).returning();
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: 3, verdict: "works", decided: [], missing: [], unread: [] }));
  await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: 1, score: 100, stages, gate: [], inputs: {} });
  return runId;
}
const work = async (siteId: string, more: Partial<typeof task.$inferInsert>) => (await db.insert(task).values({ siteId, matter: "title", place: `/${crypto.randomUUID()}`, stage: 3, strength: "medium", impact: 2, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons: [], ...more }).returning())[0].id;

it("[E.3] the panel gives the first task the one button, names the others, and counts what waits", async () => {
  const { id: siteId } = await newSite("example.com");
  const panel = async () => shown(await NextPanel({ siteId }));
  expect(await panel()).toBe("");
  const runId = await measured(siteId);
  expect(await panel()).toContain(en.score.empty);
  expect(await panel()).toContain(`href="/sites/${siteId}/data"`);
  expect(await panel()).not.toContain('data-slot="button"');
  expect(shown(await NextPanel({ siteId, planned: "what is planned" }))).toContain("what is planned");
  const first = await work(siteId, { impact: 3, reasons: [{ code: "facts_old", stage: 1, details: { hits: 7, of: 18 }, evidence: "confirmed", tool: "answers", measuredAt: new Date().toISOString(), rawResponseId: null }] });
  for (let i = 0; i < 4; i++) await work(siteId, {});
  const html = await panel();
  expect(html).toMatch(new RegExp(`<h3[^>]*>${en.tasks.matter.title.title}</h3>`));
  const [open, closed] = parts(html);
  // The proof, the effort and what waits explain the task and are closed.
  for (const said of ["Outdated: 7 of 18 answers about the firm", en.tasks.effort.s, "Waiting in the queue: 2."]) {
    expect(closed).toContain(said);
    expect(open).not.toContain(said);
  }
  expect(html.match(/Go to task/g)).toHaveLength(1);
  expect(html).toMatch(new RegExp(`href="/sites/${siteId}/tasks/${first}"[^>]*>Go to task 1<`));
  expect(html).not.toContain("On hold");
  // All are quick wins, and this one has the larger effect: said above why the matter counts.
  expect(html).toContain(`${en.score.whyFirst.impact}</p><p>${en.tasks.matter.title.why}`);
  // The website keeps bots out: the later stages wait, and the panel leads to them.
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: stage === 3 ? 0 : 3, verdict: "gap", decided: [], missing: [], unread: [] }));
  await db.update(runScore).set({ stages }).where(eq(runScore.runId, runId));
  await work(siteId, { stage: 4 });
  expect(await panel()).toMatch(/href="[^"]+\/tasks\?list=held"[^>]*>On hold: 1</);
});

it("the other tasks of now say which page they are about, and one of the whole website is only named", async () => {
  const { id: siteId } = await newSite("example.com");
  await measured(siteId);
  await work(siteId, { impact: 3, matter: "sitemap", place: "" });
  await work(siteId, { place: "/one" });
  await work(siteId, { matter: "robots", place: "" });
  const others = shown(await NextPanel({ siteId })).match(/<ol.*<\/ol>/)![0];
  expect(others).toContain("/one");
  expect(others).not.toContain(en.tasks.wholeSite);
});

it("without a task what else has to be done takes the place of the calm words", async () => {
  const { id: siteId } = await newSite("example.com");
  await measured(siteId);
  const html = shown(await NextPanel({ siteId, alerts: "[alerts]", instead: () => "[an alert to check]" }));
  expect(html).toContain("[an alert to check]");
  // Said once, and not beside "no tasks".
  expect(html).not.toContain("[alerts]");
  expect(html).not.toContain(en.score.empty);
});

const roundOf = (tasks: [string, RoundView["tasks"][number]["closed"]][]): RoundView => ({ number: 2, newest: 2, openedAt: new Date(), closedAt: null, state: "doing", tasks: tasks.map(([id, closed]) => ({ id, closed, closedAt: closed && new Date(), move: null, moved: null, verdict: null })), dueAt: null, isSecondWait: false, held: null, watched: { pages: 0, kept: null, google: null, bing: null, bots: null, cited: null }, result: null, next: [] });

it("[E.1] [E.6] the panel and the next step follow the round: its first open task has the one button, a closed one a word, and a new matter waits", async () => {
  const { id: siteId } = await newSite("example.com");
  await measured(siteId);
  const [first, second, third] = [await work(siteId, { state: "done", doneHow: "seen", doneAt: new Date() }), await work(siteId, {}), await work(siteId, {})];
  // It would be first in the queue.
  const fresh = await work(siteId, { stage: 1, impact: 3, strength: "strong" });
  const round = roundOf([[first, "done"], [second, null], [third, null]]);
  const html = shown(await NextPanel({ siteId, round, alerts: "[alerts]", moves: (id, isShort) => `[moves ${id === second ? "second" : "other"} ${isShort}]`, road: "[road]" }));
  expect(html.match(/data-slot="button"|bg-primary text-primary-foreground/g)).toHaveLength(1);
  expect(html).toContain("Go to task 2");
  expect(html).toContain(`aria-label="${en.rounds.closed.done}"`);
  const [open, closed] = parts(html);
  expect(html).not.toContain(fresh);
  // One line of what the task moves; the whole of it and why the tasks stay the same are closed.
  expect(open).toContain("[moves second true]");
  expect(closed).toContain("[moves second false]");
  expect(closed).toContain(en.rounds.fixed);
  expect(html).not.toContain("[moves other");
  expect(open).toContain("[road]");
  expect(html.indexOf("[alerts]")).toBeLessThan(html.indexOf("<h3"));
  // The number of the menu is that of the open rows: the task with the button and the others without a mark.
  const left = (page: string) => (page.match(/<h3/g)?.length ?? 0) + (page.match(/<span aria-hidden="true" class="pt-0.5/g)?.length ?? 0);
  expect(left(html)).toBe(await tasksOfNow(siteId, round));
  expect(shown(await NextPanel({ siteId, round: roundOf([[first, "done"], [second, null], [third, "dismissed"]]) }))).toContain(en.rounds.closed.dismissed);
  expect(await nextTask(siteId, round)).toMatchObject({ id: second, number: 2, of: 3, round: 2 });
});

it("[E.6] the tasks of now are counted from the round, else from the queue, and nobody knows them before the first score", async () => {
  const { id: siteId } = await newSite("example.com");
  expect(await tasksOfNow(siteId, null)).toBeNull();
  await measured(siteId);
  expect(await tasksOfNow(siteId, null)).toBe(0);
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push(await work(siteId, {}));
  expect(await tasksOfNow(siteId, null)).toBe(3);
  expect(await tasksOfNow(siteId, roundOf([[ids[0], "done"], [ids[1], null], [ids[2], "dismissed"]]))).toBe(1);
});
