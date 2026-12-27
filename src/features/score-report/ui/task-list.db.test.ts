import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { RoundView } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { run, runScore, site, task, taskDecision } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { openTasks } from "./site-result";
import { TaskList } from "./task-list";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const at = vi.hoisted(() => ({ member: "member" }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/" }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: at.member } }) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** A scored point zero of a website that keeps the bots out, so the tasks of stages 4 and 5 are held back. */
async function shut() {
  // A fixed zone: a date of the reasons is checked, and the zone of other tests moves with the hour.
  const { id: siteId } = await newSite("example.com", { timeZone: "Europe/Warsaw" });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done" }).returning();
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: stage === 3 ? 0 : 2, verdict: "partial", decided: [], missing: [], unread: [] }));
  await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: 3, score: 40, stages, gate: [], inputs: {} });
  return { siteId, runId };
}
const work = (siteId: string, places: string[], more: Partial<typeof task.$inferInsert> = {}) =>
  db.insert(task).values(places.map((place) => ({ siteId, matter: "title", place, stage: 3, strength: "medium" as const, impact: 2, effort: "s" as const, owner: "us" as const, area: "content" as const, phase: "F5", isGuess: false, reasons: [], ...more }))).returning();
const places = (name: string, count: number) => Array.from({ length: count }, (_, i) => `/${name}-${i}`);
const shown = async (siteId: string, search: Record<string, string> = {}, round?: RoundView) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await TaskList({ siteId, search, nextStep: "what comes next", round })));
/** The tasks of a part of the page, in their order. */
const tasksIn = (html: string) => [...html.matchAll(/\/tasks\/([\w-]{36})"/g)].map(([, id]) => id);
const parts = (html: string) => {
  const cut = html.indexOf('data-testid="tasks-list"');
  return { now: tasksIn(html.slice(0, cut)), list: tasksIn(html.slice(cut)) };
};

it("shows every task in one of its lists, 25 at once, and counts for the menu what is under Now and in the queue", async () => {
  const { siteId } = await shut();
  const ready = await work(siteId, places("ready", 30));
  const held = await work(siteId, places("held", 2), { stage: 4 });
  const [first, second, past] = [await shown(siteId), await shown(siteId, { page: "2" }), await shown(siteId, { page: "99" })];
  expect([parts(first).now.length, parts(first).list.length, parts(second).list.length]).toEqual([3, 25, 2]);
  const seen = [...parts(first).now, ...parts(first).list, ...parts(second).list];
  expect(seen.toSorted()).toEqual(ready.map(({ id }) => id).toSorted());
  expect(await openTasks(siteId)).toBe(seen.length);
  // A page past the end is the last one.
  expect(parts(past).list).toEqual(parts(second).list);
  expect(past).toContain("Page 2 of 2");
  expect(past).not.toContain(en.tasks.list.empty.queue);
  // While there is a task, no other next step stands beside it.
  expect(first).not.toContain("what comes next");

  const waiting = await shown(siteId, { list: "held" });
  expect(parts(waiting).list.toSorted()).toEqual(held.map(({ id }) => id).toSorted());
  expect(waiting).toContain(en.tasks.list.heldWhy);
});

it("says of each task in one row its number, place, own evidence and effort, and marks only the first as the one to do now", async () => {
  const { siteId } = await shut();
  const found = (hits: number) => ({ reasons: [{ code: "facts_old", stage: 1, details: { hits, of: 18 }, evidence: "confirmed", tool: "answers", measuredAt: "2026-12-24T10:00:00Z", rawResponseId: null }] });
  await work(siteId, ["/measured"], { impact: 3, ...found(7) });
  await work(siteId, places("plain", 3), { state: "accepted" });
  const html = await shown(siteId);
  const rows = html.split("<li ").filter((one) => one.includes("/tasks/"));
  expect(rows).toHaveLength(4);
  const [measured, plain] = [rows.filter((one) => one.includes("Outdated: 7 of 18 answers about the firm")), rows.filter((one) => one.includes("/plain-"))];
  expect([measured.length, plain.length]).toEqual([1, 3]);
  expect(measured[0]).toContain("/measured");
  // An earlier measurement than the newest result has its day beside the number.
  expect(measured[0]).toContain("(Dec 24, 2026)");
  const now = `>${en.tasks.list.now}</span>`;
  expect(rows.map((one) => [one.includes(now), one.includes(en.tasks.effort.s)])).toEqual([[true, false], [false, true], [false, true], [false, true]]);
  // The general truth about its kind stands on the page of the task.
  expect(html).not.toContain(en.tasks.matter.title.why);
  // The rule of three stands behind a press.
  expect(html).toMatch(new RegExp(`<details[^>]*><summary[^>]*>${en.tasks.list.nowWhy}</summary><p[^>]*>${en.score.nowHelp}`));
});

it("shows each closed task once, with one state, its date and its reason", async () => {
  const { siteId, runId } = await shut();
  at.member = await newMember();
  const day = (number: number) => new Date(`2026-12-0${number}T12:00:00Z`);
  const [withdrawn] = await work(siteId, ["/withdrawn"], { state: "dismissed", goneAt: day(5), lastRunId: runId });
  const [gone] = await work(siteId, ["/gone"], { state: "done", doneHow: "seen", doneAt: day(1), goneAt: day(4) });
  const [dismissed] = await work(siteId, ["/dismissed"], { state: "dismissed" });
  const [byApp] = await work(siteId, ["/seen"], { state: "done", doneHow: "seen", doneAt: day(2) });
  const [byPerson] = await work(siteId, ["/person"], { state: "done", doneHow: "person", doneAt: day(1), reasons: [{ code: "title", stage: 3, details: {}, evidence: "confirmed", tool: null, measuredAt: day(1).toISOString(), rawResponseId: null }] });
  await db.insert(taskDecision).values([
    { taskId: withdrawn.id, kind: "withdrawn", reason: "incomplete", at: day(5) },
    { taskId: withdrawn.id, kind: "dismissed", reason: "a reason from before", by: at.member, at: day(1) },
    { taskId: dismissed.id, kind: "dismissed", reason: "an archive", by: at.member, at: day(3) },
    { taskId: byPerson.id, kind: "done", by: at.member, at: day(1) },
  ]);
  const html = await shown(siteId, { list: "closed" });
  expect(parts(html).list).toEqual([withdrawn, gone, dismissed, byApp, byPerson].map(({ id }) => id));
  const rows = html.slice(html.indexOf('data-testid="tasks-list"')).split('<li class="relative grid').slice(1);
  const said = [
    [en.tasks.kind.withdrawn, en.tasks.withdrawnWhy.incomplete, "December 5, 2026"],
    [en.tasks.list.gone, en.tasks.gone, "December 4, 2026"],
    [en.tasks.state.dismissed, "Reason: an archive", "December 3, 2026"],
    [en.tasks.state.done, en.tasks.doneHow.seen, "December 2, 2026"],
    [en.tasks.state.done, en.tasks.doneHow.later, "December 1, 2026"],
  ];
  for (const [i, words] of said.entries()) for (const one of words) expect(rows[i], one).toContain(one);
  expect(rows[0]).not.toContain("a reason from before");
  // The badge says it, so the row says only why.
  expect(html).not.toContain(en.tasks.withdrawn);
  expect(rows[1]).not.toContain(en.tasks.doneHow.seen);
  // Nothing is to be done, so the page says what comes next.
  expect(html).toContain("what comes next");
  expect(await openTasks(siteId)).toBe(0);
  expect(await shown(siteId)).toContain(en.tasks.list.empty.queue);
});

it("before point zero is scored it shows no list and no count", async () => {
  const { id: siteId } = await newSite("example.com");
  await work(siteId, ["/oferta"]);
  const html = await shown(siteId);
  expect(html).toContain(en.tasks.list.before);
  expect(html).toContain("what comes next");
  expect(html).not.toContain("tasks-list");
  expect(await openTasks(siteId)).toBeNull();
});

it("[E.6] a round keeps its tasks above and the rest in the queue; once it waits, only its next step stands above", async () => {
  const { siteId } = await shut();
  const [first, second, third, fourth] = (await work(siteId, places("ready", 4))).map(({ id }) => id);
  const round = { number: 1, newest: 1, state: "doing", tasks: [second, third, fourth].map((id, i) => ({ id, closed: i ? null : "dismissed", closedAt: null, move: null, moved: null, verdict: null })) } as unknown as RoundView;
  const page = await shown(siteId, {}, round);
  expect(parts(page).now.slice(0, 3)).toEqual([second, third, fourth]);
  expect(parts(page).list).toContain(first);
  expect(page).toContain("Round 1, tasks closed: 1 of 3");
  expect(page).toContain(en.rounds.closed.dismissed);
  expect(page).toContain(`href="/sites/${siteId}/round"`);
  expect(page).not.toContain("what comes next");
  const waiting = await shown(siteId, {}, { ...round, state: "waiting" });
  expect(waiting).toContain("what comes next");
});
