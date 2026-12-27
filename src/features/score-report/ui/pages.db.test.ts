import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { LevelsView, RoundView } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { fact, run, runScore, site, task, taskDecision, type TaskReason } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { MATTERS } from "../matters";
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
async function measured(siteId: string, minutesAgo: number, { isScored = true, kind = "trial" as "trial" | "point_zero" | "cycle" } = {}) {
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
    expect(shown(await SiteResult({ id: siteId, search: { figure: "site_score" } }))).toContain("The score compares the website only with itself.");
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
  expect(await taskPage(id)).not.toContain(en.tasks.who.label);
  expect(await taskPage(id)).not.toContain(en.tasks.state.open);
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
  expect(shown(await NextPanel({ siteId, planned: "what is planned" }))).toContain("what is planned");
  const first = await work(siteId, { impact: 3, reasons: [{ code: "facts_old", stage: 1, details: { hits: 7, of: 18 }, evidence: "confirmed", tool: "answers", measuredAt: new Date().toISOString(), rawResponseId: null }] });
  for (let i = 0; i < 4; i++) await work(siteId, {});
  const html = await panel();
  expect(html).toContain(`Task 1 of 3: ${en.tasks.matter.title.title}`);
  expect(html).toContain("Outdated: 7 of 18 answers about the firm");
  expect(html.match(/Start with task/g)).toHaveLength(1);
  expect(html).toMatch(new RegExp(`href="/sites/${siteId}/tasks/${first}"[^>]*>Start with task 1<`));
  expect(html).toContain("Waiting in the queue: 2.");
  expect(html).not.toContain("On hold");
  // All are quick wins, and this one has the larger effect: said above why the matter counts.
  expect(html).toContain(`${en.score.whyFirst.impact}</p><p>${en.tasks.matter.title.why}`);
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

const reason = (code: string, details: Record<string, unknown> = {}): TaskReason => ({ code, stage: 3, details, evidence: "confirmed", tool: "answers", measuredAt: new Date().toISOString(), rawResponseId: null });
const taskShown = async (siteId: string, taskId: string, search: Record<string, string> = {}, choose?: ReactNode) => shown(await TaskPage({ siteId, taskId, nextStep: null, search, choose }));
const primaries = (html: string) => html.match(/ bg-primary text-primary-foreground/g)?.length ?? 0;

it("[U.13] every kind of task draws both views with words for all of it and one primary button", async () => {
  const { id: siteId } = await newSite("example.com");
  const errors = vi.spyOn(console, "error");
  const kinds = new Map(Object.entries(MATTERS).map(([code, { matter }]) => [matter, code]));
  for (const [matter, code] of kinds) {
    const id = await work(siteId, { matter, reasons: [reason(code)] });
    for (const who of ["me", "other"]) {
      const html = await taskShown(siteId, id, { who });
      expect(primaries(html), `${matter} ${who}`).toBe(1);
      expect(html, `${matter} ${who}`).not.toMatch(/tasks\.[a-z]/);
    }
  }
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
}, 60_000);

it("[U.13] the steps of the hand come with the proof, the places to open and the check; a developer's task starts as a request", async () => {
  const { id: siteId } = await newSite("example.com", { platform: "wordpress" });
  const id = await work(siteId, { matter: "reindex", place: "/offer", reasons: [reason("facts_old", { hits: 7, of: 18 })] });
  const own = await taskShown(siteId, id);
  expect(own).toContain("Outdated: 7 of 18 answers about the firm");
  expect(own).toContain(`href="/sites/${siteId}/ai"`);
  expect(own).toContain('href="https://example.com/offer" target="_blank"');
  expect(own).toContain('href="https://example.com/wp-admin/"');
  expect(own).toContain(en.tasks.step.change);
  expect(own).not.toContain(en.tasks.send.title);
  // The state of an open task is heard, not seen.
  expect(own).toMatch(/class="[^"]*sr-only[^"]*" data-testid="task-state"/);
  expect(await taskShown(siteId, await work(siteId, { owner: "developer" }))).toContain(en.tasks.send.title);
  await db.update(task).set({ state: "accepted" }).where(eq(task.id, id));
  const other = await taskShown(siteId, id, { who: "other" });
  expect(other).not.toMatch(/class="[^"]*sr-only[^"]*" data-testid="task-state"/);
  expect(other).toContain("Where: https://example.com/offer");
  expect(other).toContain(en.tasks.actions.copyClaude);
});

it("[U.13] a closed task has no steps, shows what was found and offers to come back", async () => {
  const { id: siteId } = await newSite("example.com");
  const html = await taskShown(siteId, await work(siteId, { state: "dismissed", reasons: [reason("title")] }));
  expect(html).not.toContain(en.tasks.who.label);
  expect(html).toContain('<details open=""');
  expect(html).toContain(en.tasks.actions.reopen);
  expect(primaries(html)).toBe(0);
});

it("[U.13] a guess says so and asks to check first", async () => {
  const { id: siteId } = await newSite("example.com");
  const html = await taskShown(siteId, await work(siteId, { isGuess: true, reasons: [reason("title")] }));
  expect(html).toContain(`To check: ${en.tasks.matter.title.title}</h1>`);
  expect(html).toContain(en.tasks.guessWhat);
});

it("[U.13] a task that asks and has nothing ready is a decision first; the steps come with the answer", async () => {
  const { id: siteId } = await newSite("example.com");
  const sides = [{ value: "240 zł", address: "/offer" }, { value: "250 zł", address: "/" }];
  const price = (details: Record<string, unknown>, place = "Repair") => work(siteId, { matter: "price_truth", place, reasons: [reason("price_differs", { subject: "Repair", ...details })] });
  const id = await price({ sides });
  const decision = await taskShown(siteId, id, {}, "the buttons");
  expect(decision).toContain(`${en.tasks.matter.price_truth.ask}</h1>`);
  expect(decision).toContain("the buttons");
  expect(decision).toContain(en.tasks.decide.after);
  expect(decision).not.toContain(en.tasks.who.label);
  // Nothing to pick from: one way on, to the facts.
  const none = await taskShown(siteId, await price({}, "/prices"), {}, "the buttons");
  expect(none).not.toContain("the buttons");
  expect(none).toContain(en.tasks.decide.toFacts);
  expect(primaries(none)).toBe(1);
  await db.insert(fact).values({ siteId, type: "price", subject: "Repair", value: "240 zł", source: "owner", reference: "a call", sourceDate: "2026-12-01", confirmedAt: new Date() });
  const settled = await taskShown(siteId, id, {}, "the buttons");
  expect(settled).not.toContain("the buttons");
  expect(settled).toContain(en.tasks.step.copy.fact);
  expect(settled).toContain('value="240 zł"');
});

it("[U.13] a guess on the decision screen stays something to check, and says how to say both are true", async () => {
  const { id: siteId } = await newSite("example.com");
  const sides = [{ value: "120 zł", address: "/offer" }, { value: "180 zł", address: "/" }];
  const guess = { ...reason("price_to_check", { subject: "Repair", sides }), evidence: "hypothesis" as const };
  const html = await taskShown(siteId, await work(siteId, { matter: "price_truth", place: "Repair", isGuess: true, reasons: [guess] }), {}, "the buttons");
  expect(html).toContain(`To check: ${en.tasks.matter.price_truth.title}</h1>`);
  expect(html).toContain(en.tasks.guessWhat);
  expect(html).toContain(en.tasks.matter.price_truth.ask);
  expect(html).toContain("You are choosing: price, Repair");
  expect(html).toContain(en.tasks.decide.both);
  // Nothing confirmed ends by this pick.
  expect(html).not.toContain(en.tasks.decide.ends);
});

it("[U.13] says above the buttons what is picked and what the pick ends", async () => {
  const { id: siteId } = await newSite("example.com");
  const sides = [{ value: "600 100 200", address: "/offer" }, { value: "600 300 400", address: "/" }];
  const phone = await work(siteId, { matter: "contact_agrees", place: "", reasons: [reason("phone_differs", { sides })] });
  expect(await taskShown(siteId, phone, {}, "the buttons")).toContain("You are choosing: phone<");
  for (const value of ["240 zł", "250 zł"]) await db.insert(fact).values({ siteId, type: "price", subject: "Repair", value, source: "owner", reference: "a call", sourceDate: "2026-12-01", confirmedAt: new Date() });
  const price = await work(siteId, { matter: "price_truth", place: "Repair", reasons: [reason("price_differs", { subject: "Repair" })] });
  expect(await taskShown(siteId, price, {}, "the buttons")).toContain(en.tasks.decide.ends);
});

it("[E.5] promises that a word closes the task only when every reason is one the app never sees", async () => {
  const { id: siteId } = await newSite("example.com");
  const own = async (...codes: string[]) => taskShown(siteId, await work(siteId, { matter: "name_confused", place: `/${codes.length}`, reasons: codes.map((code) => reason(code)) }), { who: "me" });
  expect(await own("name_collision")).toContain(en.tasks.checkBy.person);
  const mixed = await own("name_collision", "firm_confused");
  // "About this task" still names both ways; the sentence beside the button is the one that holds.
  expect(mixed.split("<details")[0]).toContain(en.tasks.checkBy.next_measurement);
  expect(mixed.split("<details")[0]).not.toContain("Your word closes");
});

it("[U.13] with more than three pages says how many have no button", async () => {
  const { id: siteId } = await newSite("example.com");
  const html = await taskShown(siteId, await work(siteId, { matter: "sitemap", place: "", reasons: [reason("sitemap_route_missing", { routes: ["/a", "/b", "/c", "/d", "/e"] })] }), { who: "me" });
  expect(html).toContain("More pages to change: 2.");
  expect(html).toContain("opens in a new tab");
});

const roundOf = (tasks: [string, RoundView["tasks"][number]["closed"]][]): RoundView => ({ number: 2, newest: 2, openedAt: new Date(), closedAt: null, state: "doing", tasks: tasks.map(([id, closed]) => ({ id, closed, closedAt: closed && new Date(), move: null, moved: null, verdict: null })), dueAt: null, isSecondWait: false, held: null, watched: { pages: 0, kept: null, google: null, bing: null, bots: null, cited: null }, result: null, next: [] });

it("[E.1] [E.6] the panel and the next step follow the round: its first open task has the one button, a closed one a word, and a new matter waits", async () => {
  const { id: siteId } = await newSite("example.com");
  await measured(siteId, 5, { kind: "point_zero" });
  const [first, second, third] = [await work(siteId, { state: "done", doneHow: "seen", doneAt: new Date() }), await work(siteId, {}), await work(siteId, {})];
  // It would be first in the queue.
  const fresh = await work(siteId, { stage: 1, impact: 3, strength: "strong" });
  const round = roundOf([[first, "done"], [second, null], [third, null]]);
  const html = shown(await NextPanel({ siteId, round, alerts: "[alerts]", moves: (id, isShort) => `[moves ${id === second ? "second" : "other"} ${isShort}]`, road: "[road]" }));
  expect(html).toContain("Round 2, task 2 of 3");
  expect(html.match(/data-slot="button"|bg-primary text-primary-foreground/g)).toHaveLength(1);
  expect(html).toContain("Start with task 2");
  expect(html).toContain(`>${en.rounds.closed.done}<`);
  expect(html).not.toContain(fresh);
  expect(html).toContain("[moves second false]");
  expect(html).toContain("[moves other true]");
  expect(html).toContain("[road]");
  expect(html.indexOf("[alerts]")).toBeLessThan(html.indexOf("Round 2, task 2 of 3"));
  expect(await nextTask(siteId, round)).toMatchObject({ id: second, number: 2, of: 3, round: 2 });
});

it("[E.8] score and stages say what moved since point zero, worse as plainly as better, with its reason", async () => {
  const { id: siteId } = await newSite("example.com");
  const levels: LevelsView = {
    levels: ([1, 2, 3, 4, 5] as const).map((stage) => ({ stage, now: stage === 3 ? 1 : 3, zero: stage === 2 ? 1 : 3, previous: null, sinceZero: stage === 3 ? "worse" : stage === 2 ? "better" : "same", sincePrevious: null, differs: null, isWon: stage !== 3, lost: null, missing: [] })),
    score: { now: 60, zero: 80, previous: 60, sinceZero: "worse", sincePrevious: "same", differs: null, best: null }, milestones: [],
  };
  const result = async () => shown(await SiteResult({ id: siteId, search: {}, levels }));
  await measured(siteId, 9, { kind: "point_zero" });
  // Point zero has nothing before it.
  expect(await result()).not.toContain("data-side");
  await measured(siteId, 5, { kind: "cycle" });
  const repair = await work(siteId, { stage: 3 });
  const html = await result();
  const score = html.split('data-testid="score-moved"')[1].split("</p></div>")[0];
  expect(score).toContain("Worse: it was 80, now 60");
  expect(score).toContain(`A likely reason: ${en.score.stage[3]}.`);
  expect(html.match(/data-side="worse"/g)).toHaveLength(2);
  expect(html.match(/data-side="better"/g)).toHaveLength(1);
  expect(html).toContain(en.compared.reasonUnknown);
  expect(html).toContain(`href="/sites/${siteId}/tasks/${repair}"`);
  // Without a word it says why there is none.
  Object.assign(levels.score, { sinceZero: null, sincePrevious: null, differs: "questions" });
  Object.assign(levels.levels[4], { sinceZero: null, differs: "reading" });
  const silent = await result();
  expect(silent.split('data-testid="score-moved"')[1]).toMatch(/^>\s*<p[^>]*>Not compared with point zero: other questions were asked\./);
  expect(silent).toContain("Not compared with point zero: another model or other instructions read the answers.");
});
