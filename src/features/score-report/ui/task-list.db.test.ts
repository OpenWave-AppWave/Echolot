import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { RoundView } from "@/lib/comparison";
import { db } from "@/platform/db/client";
import { run, runScore, site, task, taskDecision } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { MATTERS } from "../matters";
import { SiteResult, tasksOfNow } from "./site-result";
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
  // The button under the tasks of now leads to one of them again.
  return { now: tasksIn(html.slice(0, cut).replace(/<a data-slot="button".*?<\/a>|<a[^>]*bg-primary[^>]*>/g, "")), list: tasksIn(html.slice(cut)) };
};

const kindsOf = (count: number) => [...new Set(Object.values(MATTERS).filter(({ scope }) => scope === "page").map(({ matter }) => matter))].slice(0, count);
/** The number a figure shows, by its label. */
const figure = (html: string, label: string) => Number(new RegExp(`aria-label="${label}: ([\\d,]+)"`).exec(html)?.[1].replace(",", ""));
/** What stands on each tab. */
const tabs = (html: string) => (["queue", "held", "closed"] as const).map((list) => Number(new RegExp(`${en.tasks.list[list]}<span[^>]*>(\\d+)`).exec(html)?.[1]));

it("[U.12] shows 25 kinds of tasks at once and every task once, and counts them in its figures and tabs", async () => {
  const { siteId } = await shut();
  const kinds = kindsOf(20);
  // As sure and as a guess, which are two kinds.
  const ready = (await Promise.all(kinds.flatMap((matter) => [work(siteId, ["/sure"], { matter }), work(siteId, ["/guess"], { matter, isGuess: true })]))).flat();
  const held = await work(siteId, places("held", 2), { stage: 4 });
  const [first, second, past] = [await shown(siteId), await shown(siteId, { page: "2" }), await shown(siteId, { page: "99" })];
  expect([parts(first).now.length, parts(first).list.length, parts(second).list.length]).toEqual([3, 25, 12]);
  const seen = [...parts(first).now, ...parts(first).list, ...parts(second).list];
  expect(seen.toSorted()).toEqual(ready.map(({ id }) => id).toSorted());
  expect(first).toContain("40 tasks cover 40 kinds of issue.");
  expect([en.tasks.group.done, en.tasks.group.todo, en.tasks.group.held].map((label) => figure(first, label))).toEqual([0, 40, 2]);
  expect(tabs(first)).toEqual([37, 2, 0]);
  // A page past the end is the last one, and a word that is no list, kind, stage or page says nothing.
  expect(parts(past).list).toEqual(parts(second).list);
  expect(past).toContain("Page 2 of 2");
  expect(await shown(siteId, { list: "x", kind: "toString", guess: "2", stage: "9", page: "-1" })).toBe(first);
  // While there is a task, no other next step stands beside it.
  expect(first).not.toContain("what comes next");

  const waiting = await shown(siteId, { list: "held" });
  expect(parts(waiting).list.toSorted()).toEqual(held.map(({ id }) => id).toSorted());
  expect(waiting).toContain(en.tasks.list.heldWhy);
  // What is held back has no place in the queue.
  expect(waiting).not.toContain("in the queue ");
});

it("makes 40 pages with one fault one row that opens into ten of them and leads to all, each to its own task", async () => {
  const { siteId } = await shut();
  await work(siteId, places("now", 3), { matter: "noindex", impact: 3 });
  const ready = await work(siteId, places("ready", 40), { reasons: [] });
  await work(siteId, ["/other"], { matter: "description", impact: 1 });
  const html = await shown(siteId);
  const rows = html.split('data-testid="tasks-list"')[1].split("<details").slice(1);
  expect(rows[0]).toContain(en.tasks.matter.title.many);
  expect(rows[0]).toContain("40 pages");
  expect(rows[0]).toContain("in the queue 4 to 43");
  expect(html.split(`<span class="block font-medium">${en.tasks.matter.title.many}`)).toHaveLength(2);
  expect(tasksIn(rows[0].split("</details>")[0])).toHaveLength(10);
  expect(html).toContain(`href="/sites/${siteId}/tasks?kind=title#tasks-list"`);
  const [first, second] = [await shown(siteId, { kind: "title" }), await shown(siteId, { kind: "title", page: "2" })];
  expect([parts(first).list.length, parts(second).list.length]).toEqual([25, 15]);
  expect([...parts(first).list, ...parts(second).list].toSorted()).toEqual(ready.map(({ id }) => id).toSorted());
  expect(first).toContain(en.tasks.group.back);
  // The list that was asked for is not pushed down by the tasks of now.
  expect(first).not.toContain('data-testid="tasks-now"');
  expect(first).toContain(`href="/sites/${siteId}/tasks?kind=title&amp;page=2"`);
  // Each keeps its place in the queue.
  expect(second.split('data-testid="tasks-list"')[1]).toContain(">43</span>");
  // A kind that nothing in the list belongs to is as if nobody asked for it.
  expect(await shown(siteId, { kind: "title", guess: "1" })).toBe(html);
});

it("shows as many open tasks of a stage as the overview says of it, also of a matter of several stages and of one that is held back", async () => {
  const { siteId } = await shut();
  await work(siteId, places("dead", 3), { matter: "dead_address", stage: 3 });
  await work(siteId, places("gone", 12), { matter: "dead_address", stage: 1 });
  await work(siteId, places("link", 5), { matter: "dead_address", stage: 4 });
  await work(siteId, ["/closed"], { state: "done", doneHow: "seen", doneAt: new Date(), stage: 3 });
  const overview = renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await SiteResult({ id: siteId, search: {} })));
  const steps = overview.split("</ol>")[0].split("<li").slice(1);
  for (const [stage, count] of [[1, 12], [3, 3], [4, 5]]) {
    const href = new RegExp(`href="/sites/${siteId}/tasks\\?([^"]+)"`).exec(steps[stage - 1])![1].replaceAll("&amp;", "&");
    expect(steps[stage - 1]).toContain(`${count} tasks`);
    const search = Object.fromEntries(new URLSearchParams(href));
    expect(search).toEqual({ stage: `${stage}`, ...(stage === 4 && { list: "held" }) });
    const page = await shown(siteId, search);
    expect(page).toContain(`Only stage ${stage}: `);
    const all = await shown(siteId, { ...search, kind: "dead_address" });
    expect(new Set([...parts(page).now, ...parts(all).list]).size, `stage ${stage}`).toBe(count);
    const [queue, held] = tabs(page);
    expect(parts(page).now.length + queue + held).toBe(count);
    // The figures still count the whole website.
    expect(figure(page, en.tasks.group.todo)).toBe(15);
    expect(page).toContain(`href="/sites/${siteId}/tasks${stage === 4 ? "?list=held" : ""}"`);
  }
  // A stage without a task leads to its evidence, and says so on the page of the tasks too.
  expect(steps[1]).toContain(`href="/sites/${siteId}?stage=2#evidence"`);
  expect(steps[1]).toContain(en.overview.stageProof);
  const none = await shown(siteId, { stage: "2" });
  expect(none).toContain(en.tasks.group.noStage);
  expect(none).not.toContain('data-testid="tasks-list"');
  // An empty list of a stage that has tasks elsewhere is no denial.
  const empty = await shown(siteId, { stage: "3", list: "held" });
  expect(empty).toContain(en.tasks.group.noStageList);
  expect(empty).not.toContain(en.tasks.list.empty.held);
});

it("says of each task in one row its number, place, own evidence and effort, and has one button for the first", async () => {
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
  for (const one of rows) expect(one).toContain(", small effort");
  // One button, to the first task.
  expect(html.match(/Go to task 1</g)).toHaveLength(1);
  // Under the name of its column one word is enough.
  expect(rows[3]).toContain(`${en.tasks.group.effort}: </span>${en.tasks.group.short.s}`);
  // The general truth about its kind stands on the page of the task.
  expect(html).not.toContain(en.tasks.matter.title.why);
  // The rule of three and what the figures count stand behind a press.
  const [, more] = html.split(`>${en.overview.whereFrom}</summary>`);
  for (const said of [en.score.nowHelp, en.metrics.tasks_done.what, en.metrics.tasks_open.what, en.metrics.tasks_held.what]) expect(more, said).toContain(said);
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
  // Done are the three that somebody or the app closed as done; the list has all five.
  expect(figure(html, en.tasks.group.done)).toBe(3);
  expect(tabs(html)).toEqual([0, 0, 5]);
  expect(html).toContain(en.tasks.group.none);
  // Nothing is to be done, so the page says what comes next.
  expect(html).toContain("what comes next");
  expect(await tasksOfNow(siteId, null)).toBe(0);
  expect(await shown(siteId)).toContain(en.tasks.list.empty.queue);
});

it("before point zero is scored it shows no list and no count", async () => {
  const { id: siteId } = await newSite("example.com");
  await work(siteId, ["/oferta"]);
  const html = await shown(siteId);
  expect(html).toContain(en.tasks.list.before);
  expect(html).toContain("what comes next");
  expect(html).not.toContain("tasks-list");
  expect(await tasksOfNow(siteId, null)).toBeNull();
});

it("[E.6] a round keeps its tasks above and the rest in the queue; once it waits, only its next step stands above", async () => {
  const { siteId } = await shut();
  const [first, second, third, fourth] = (await work(siteId, places("ready", 4))).map(({ id }) => id);
  const round = { number: 1, newest: 1, state: "doing", tasks: [second, third, fourth].map((id, i) => ({ id, closed: i ? null : "dismissed", closedAt: null, move: null, moved: null, verdict: null })) } as unknown as RoundView;
  const page = await shown(siteId, {}, round);
  expect(parts(page).now.slice(0, 3)).toEqual([second, third, fourth]);
  expect(parts(page).list).toContain(first);
  // The queue goes on after the tasks above it, so no number stands twice.
  expect(page.split('data-testid="tasks-list"')[1]).toContain(">4</span>");
  expect(page).toContain("Round 1, tasks closed: 1 of 3");
  expect(page).toContain(en.rounds.closed.dismissed);
  expect(page).toContain(`href="/sites/${siteId}/round"`);
  expect(page).not.toContain("what comes next");
  const waiting = await shown(siteId, {}, { ...round, state: "waiting" });
  expect(waiting).toContain("what comes next");
});
