import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays } from "@/lib/days";
import type { Compared, FigureMoved, RoundDeps } from "@/lib/comparison";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { answer, botHit, page, question, questionSet, round, run, runPlan, runScore, runStep, site, siteChange, siteSource, task, taskDecision, topicAnswer } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { startRound } from "./actions/next-round";
import { planCycles } from "./plan";
import { historyOf, movesOf, roundOf } from "./rounds";

vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

beforeEach(async () => void (await db.delete(site)));
afterEach(() => void vi.useRealTimers());
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const zone = "Europe/Warsaw";
/** Day 0 is September 1, 2026: point zero is measured on it, and the round opens the same evening. */
const at = (day: number, time = "12:00") => localInstant(addDays("2026-09-01", day), time, zone);
const STAGES = [1, 2, 3, 4, 5].map((stage) => ({ stage, verdict: "partial", points: 2, decided: [], missing: [], unread: [] }));

type Spec = { matter: string; place: string; area?: "content" | "technical" | "off_site" };
const TASKS: Spec[] = [{ matter: "title", place: "/oferta" }, { matter: "offer_elements", place: "/cennik" }, { matter: "robots", place: "", area: "technical" }];

async function measured(specs: Spec[] = TASKS, values: Partial<typeof site.$inferInsert> = {}) {
  const by = await newMember();
  const { id: siteId } = await newSite("example.com", { timeZone: zone, measureSince: at(0, "20:00"), ...values });
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Ile kosztuje naprawa?")).returning();
  const pages = new Map((await db.insert(page).values(["/oferta", "/cennik"].map((address) => ({ siteId, address, studied: true }))).returning()).map(({ id, address }) => [address, id]));
  const measure = async (when: Date, kind: "point_zero" | "cycle" = "cycle", status: "done" | "failed" | "running" | "waiting" = "done") => {
    const isEnded = status === "done";
    const [{ id }] = await db.insert(run).values({ siteId, kind, status, createdAt: when, finishedAt: isEnded ? new Date(when.getTime() + 3_600_000) : null }).returning();
    if (isEnded) await db.insert(answer).values({ siteId, runId: id, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Polecam.", language: "pl", answeredAt: when });
    // The planner took the row away when it started this one.
    await db.delete(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "cycle")));
    return id;
  };
  const zero = await measure(at(0), "point_zero");
  await db.insert(runScore).values({ siteId, runId: zero, version: 1, rulesVersion: 4, score: 60, bottleneck: 1, stages: STAGES, gate: [], inputs: {} });
  const add = async ({ matter, place, area = "content" }: Spec) => (await db.insert(task).values({ siteId, matter, place, pageId: pages.get(place), area, stage: 3, strength: "strong", impact: 3, effort: "s", owner: "us", phase: "F5", isGuess: false, reasons: [] }).returning())[0].id;
  const ids: string[] = [];
  for (const one of specs) ids.push(await add(one));
  const decide = async (id: string, kind: "done" | "dismissed", when: Date) => {
    await db.update(task).set(kind === "done" ? { state: "done", doneHow: "person", doneAt: when } : { state: "dismissed" }).where(eq(task.id, id));
    await db.insert(taskDecision).values({ taskId: id, kind, at: when, by, reason: kind === "dismissed" ? "Nie teraz" : null });
  };
  /** The worker looks, and gives the day it plans the next measurement for. */
  const plan = async (now: Date) => {
    await planCycles(now);
    return (await db.select().from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, "cycle"))))[0]?.startsAt;
  };
  await plan(at(0, "20:00"));
  const visit = (path: string, when: Date) => db.insert(botHit).values({ siteId, hash: `${path} ${when.toISOString()}`, at: when, bot: "OAI-SearchBot", kind: "page", method: "GET", path, status: 200, userAgent: "x", source: "server", verdict: "verified" });
  return { siteId, by, zero, ids, add, decide, plan, measure, visit };
}

const figure = (metric: FigureMoved["metric"], side: FigureMoved["side"], noise: number | null = 0.1): FigureMoved => ({ metric, basis: "searched", then: { hits: 2, of: 10 }, now: { hits: side === "better" ? 8 : side === "worse" ? 0 : 2, of: 10 }, noise, side });
const NONE = figure("own_cited", null);
const comparison = (figures: FigureMoved[], cited: string[] = [], more: Partial<Extract<Compared, { state: "ok" }>> = {}): Compared => ({
  state: "ok", pairs: { shared: 1, of: 1 }, gone: [], figures, levels: { found: NONE, mentioned: NONE, recommended: NONE, first: NONE }, questions: [], cited: cited.map((page) => ({ page, answers: 1, better: ["a"] })), wrong: [], domains: [], mentions: [], models: [], ...more,
});
const depsOf = (compared: Compared = comparison([])): RoundDeps => ({ compare: async () => compared, phrases: async () => null });
const words = (view: Awaited<ReturnType<typeof roundOf>>) => view!.tasks.map(({ verdict }) => verdict && ("why" in verdict ? verdict.why : verdict.word));

describe("[E.6] a round", () => {
  it("opens once by itself with the tasks to do now, also while the measurement does not repeat itself", async () => {
    const { siteId, ids, plan, add } = await measured(TASKS, { measureSince: null });
    await add({ matter: "bot_access", place: "", area: "technical" });
    await plan(at(1));
    const rounds = await db.select().from(round).where(eq(round.siteId, siteId));
    expect(rounds).toMatchObject([{ number: 1, openedAt: at(0, "20:00"), closedAt: null }]);
    expect(rounds[0].taskIds.toSorted()).toEqual(ids.toSorted());
  });

  it("does not open without a score, nor without a task", async () => {
    const { siteId } = await measured([]);
    expect(await roundOf(siteId, undefined, depsOf())).toBeNull();
  });

  it("keeps its tasks through a measurement that comes while one is open", async () => {
    const { siteId, ids, decide, measure, add } = await measured();
    await decide(ids[0], "done", at(1));
    await decide(ids[1], "done", at(2));
    await add({ matter: "bot_access", place: "", area: "technical" });
    await measure(at(16, "06:00"));
    const view = await roundOf(siteId, undefined, depsOf(), at(17));
    expect(view).toMatchObject({ number: 1, state: "doing", dueAt: null, held: null, result: null, next: [] });
    expect(view!.tasks.map(({ closed }) => closed).toSorted()).toEqual(["done", "done", null]);
    expect(view!.tasks.map(({ id }) => id).toSorted()).toEqual(ids.toSorted());
    expect(words(view)).toEqual([null, null, null]);
  });

  it("waits 14 days after its last change, and the measurement is planned for that day", async () => {
    const { siteId, ids, decide, plan } = await measured();
    await decide(ids[0], "done", at(1));
    await decide(ids[1], "dismissed", at(2));
    await decide(ids[2], "done", at(3));
    expect(await plan(at(3, "13:00"))).toEqual(at(17, "06:00"));
    expect(await roundOf(siteId, undefined, depsOf(), at(3, "13:00"))).toMatchObject({ state: "waiting", held: null, dueAt: at(17, "06:00"), isSecondWait: false });
    // A change that was meant and came after the last task moves the round no further.
    await db.insert(siteChange).values({ siteId, at: at(5), field: "price", before: "1", after: "2", planned: true });
    expect(await plan(at(5, "13:00"))).toEqual(at(17, "06:00"));
  });

  it("is judged on its day also when the monthly measurement comes a few days before it", async () => {
    const { siteId, ids, decide, plan, measure } = await measured([TASKS[0]]);
    await decide(ids[0], "done", at(20));
    expect(await plan(at(20, "13:00"))).toEqual(at(30, "06:00"));
    await measure(at(30, "06:00"));
    expect(await plan(at(30, "08:00"))).toEqual(at(34, "06:00"));
    expect(await roundOf(siteId, undefined, depsOf(), at(31))).toMatchObject({ state: "waiting", dueAt: at(34, "06:00") });
  });

  it("waits once more, to day 28, when nobody was seen reading the changed page, and then nobody can tell", async () => {
    const { siteId, ids, decide, plan, measure } = await measured([TASKS[0]]);
    await decide(ids[0], "done", at(1));
    await measure(at(15, "06:00"));
    const deps = depsOf(comparison([figure("titles_fresh", "better")]));
    const early = await roundOf(siteId, undefined, deps, at(16));
    expect(early).toMatchObject({ state: "waiting", isSecondWait: true, dueAt: at(29, "06:00"), result: null, next: [] });
    expect(words(early)).toEqual(["too_early"]);
    expect(await plan(at(16))).toEqual(at(29, "06:00"));
    const last = await measure(at(29, "06:00"));
    const view = await roundOf(siteId, undefined, deps, at(30));
    expect(view).toMatchObject({ state: "judged", isSecondWait: false, dueAt: null, result: { runId: last } });
    expect(words(view)).toEqual(["no_sign"]);
    expect(await plan(at(30))).toEqual(at(59, "06:00"));
  });

  it("is judged on day 14 once a bot read the page after the change, and by no visit from before it", async () => {
    const { siteId, ids, decide, measure, visit } = await measured([TASKS[0]]);
    await decide(ids[0], "done", at(1));
    await db.insert(siteSource).values({ siteId, kind: "logs", state: "connected" });
    await visit("/oferta/", at(1, "08:00"));
    expect((await roundOf(siteId, undefined, depsOf(), at(8)))!.watched).toMatchObject({ pages: 1, bots: 0, google: null, bing: null, cited: null, kept: null });
    await visit("/oferta/?utm_source=x", at(9));
    expect((await roundOf(siteId, undefined, depsOf(), at(10)))!.watched).toMatchObject({ bots: 1 });
    await measure(at(15, "06:00"));
    const view = await roundOf(siteId, undefined, depsOf(comparison([figure("titles_fresh", "better")], ["example.com/oferta"])), at(16));
    expect(view).toMatchObject({ state: "judged", tasks: [{ moved: { side: "better" } }] });
    expect(words(view)).toEqual(["helped"]);
  });

  it("is open again when a member takes a task back, and starts its 14 days anew when a task is done a second time", async () => {
    const { siteId, by, ids, decide, measure } = await measured([TASKS[2]]);
    await decide(ids[0], "done", at(1));
    await db.insert(taskDecision).values({ taskId: ids[0], kind: "reopened", at: at(2), by });
    await db.update(task).set({ state: "open", doneAt: null, doneHow: null });
    expect(await roundOf(siteId, undefined, depsOf(), at(3))).toMatchObject({ state: "doing", tasks: [{ closed: null }] });
    await decide(ids[0], "done", at(10));
    await measure(at(15, "06:00"));
    expect(await roundOf(siteId, undefined, depsOf(), at(16))).toMatchObject({ state: "waiting", isSecondWait: false, dueAt: at(24, "06:00") });
    await measure(at(24, "06:00"));
    // About no page, so nobody has to read one first.
    const view = await roundOf(siteId, undefined, depsOf(comparison([figure("own_cited", "better")], ["example.com"])), at(25));
    expect(words(view)).toEqual(["helped"]);
  });

  it("waits for a sign of the page that answers a question, as the measurement found it", async () => {
    const { siteId, ids, decide, measure, visit } = await measured([{ matter: "answer_question", place: "topic" }]);
    const [{ topicId }] = await db.select({ topicId: question.topicId }).from(question);
    await db.update(task).set({ topicId, place: topicId, reasons: [{ code: "question_unanswered", stage: 5, details: { question: "Ile kosztuje naprawa?" }, evidence: "confirmed", tool: null, measuredAt: at(0).toISOString(), rawResponseId: null }] });
    await decide(ids[0], "done", at(1));
    const runId = await measure(at(15, "06:00"));
    const [prices] = await db.select().from(page).where(eq(page.address, "/cennik"));
    await db.insert(topicAnswer).values({ runId, topicId, state: "yes", pageId: prices.id, quote: "od 249 zł", model: "example/reader", promptVersion: 1 });
    const deps = depsOf(comparison([], ["example.com/cennik"], { questions: [{ key: "a", question: "Ile kosztuje naprawa?", topicId, figures: [figure("own_cited", "better")] }] }));
    expect(words(await roundOf(siteId, undefined, deps, at(16)))).toEqual(["too_early"]);
    await visit("/cennik", at(9));
    const view = await roundOf(siteId, undefined, deps, at(16));
    expect(view!.tasks[0].move).toMatchObject({ metric: "own_cited", question: "Ile kosztuje naprawa?" });
    expect(words(view)).toEqual(["helped"]);
  });

  it("gives no date while the measurement does not repeat itself, and says what holds it", async () => {
    const { siteId, ids, decide, plan, measure } = await measured([TASKS[2]]);
    await decide(ids[0], "done", at(1));
    const held = async () => { const { held, dueAt } = (await roundOf(siteId, undefined, depsOf(), at(16)))!; return [held, dueAt]; };
    await db.update(site).set({ measureSince: null });
    expect(await held()).toEqual(["off", null]);
    expect(await plan(at(16))).toBeUndefined();
    await db.update(site).set({ measureSince: at(0), autoPausedAt: at(2) });
    expect(await held()).toEqual(["paused", null]);
    await db.update(site).set({ autoPausedAt: null });
    // The worker was off on the day: the next morning.
    expect(await held()).toEqual([null, at(17, "06:00")]);
    const id = await measure(at(15, "06:00"), "cycle", "waiting");
    expect(await held()).toEqual(["running", at(15, "06:00")]);
    await db.insert(runStep).values({ runId: id, position: 1, key: "read", status: "waiting", errorCode: "reading_limit" });
    expect(await held()).toEqual(["limit", at(15, "06:00")]);
  });
});

describe("[M.4] the tasks of a judged round", () => {
  it("are judged each by itself, and one that the measurement still sees is not called done", async () => {
    const { siteId, ids, decide, measure, visit } = await measured();
    for (const id of ids) await decide(id, "done", at(1));
    for (const path of ["/oferta", "/cennik"]) await visit(path, at(5));
    await measure(at(15, "06:00"));
    await db.insert(taskDecision).values({ taskId: ids[2], kind: "reopened", at: at(15, "06:30") });
    await db.update(task).set({ state: "open", doneAt: null, doneHow: null }).where(eq(task.id, ids[2]));
    const of = (view: Awaited<ReturnType<typeof roundOf>>) => Object.fromEntries(view!.tasks.map(({ id }, i) => [ids.indexOf(id), words(view)[i]]));
    const deps = depsOf(comparison([figure("titles_fresh", "better"), figure("buying_presence", "worse")]));
    const view = await roundOf(siteId, undefined, deps, at(16));
    expect(of(view)).toEqual({ 0: "not_cited", 1: "worse", 2: "still_there" });
    expect(view!.next).toEqual([ids[2]]);
    expect(of(await roundOf(siteId, undefined, depsOf({ state: "reading_differs" }), at(16)))).toMatchObject({ 0: "reading_differs", 1: "reading_differs" });
  });

  it("[E.6] about phrases are held against their places before the round and in the measurement that judges it, also once it is closed", async () => {
    const { siteId, ids, zero, decide, measure } = await measured([{ matter: "phrases", place: "", area: "content" }]);
    await decide(ids[0], "done", at(1));
    const last = await measure(at(15, "06:00"));
    const [from, to] = await Promise.all([zero, last].map(async (id) => (await db.select().from(run).where(eq(run.id, id)))[0].createdAt));
    const fell = { then: { hits: 4, of: 8 }, now: { hits: 1, of: 8 }, noise: null, side: "worse" as const };
    const deps: RoundDeps = { ...depsOf(), phrases: async (_, between) => (between?.from.getTime() === from.getTime() && between.to.getTime() === to.getTime() ? fell : null) };
    expect((await roundOf(siteId, undefined, deps, at(16)))!.tasks[0]).toMatchObject({ moved: fell, verdict: { word: "worse" } });
    await db.update(round).set({ closedAt: at(16) }).where(eq(round.siteId, siteId));
    expect((await roundOf(siteId, 1, deps, at(40)))!.tasks[0]).toMatchObject({ moved: fell, verdict: { word: "worse" } });
    // Whether a better answer cites the page is not known where the answers are not compared.
    const rose = { ...fell, now: { hits: 7, of: 8 }, side: "better" as const };
    const risen = async (compared: Compared) => words(await roundOf(siteId, 1, { ...depsOf(compared), phrases: async () => rose }, at(40)));
    expect(await risen({ state: "unread" })).toEqual(["unread"]);
    expect(await risen(comparison([]))).toEqual(["not_cited"]);
  });

  it("get no credit when the website changed in another way, while the change of the task itself is no other one", async () => {
    const { siteId, ids, decide, measure, visit } = await measured([TASKS[0]]);
    await decide(ids[0], "done", at(1));
    await visit("/oferta", at(5));
    await measure(at(15, "06:00"));
    const deps = depsOf(comparison([figure("titles_fresh", "better")], ["example.com/oferta"]));
    const [offer, prices] = await Promise.all(["/oferta", "/cennik"].map(async (address) => (await db.select().from(page).where(eq(page.address, address)))[0].id));
    const change = (pageId: string, field: "title" | "price", planned = false) => db.insert(siteChange).values({ siteId, pageId, at: at(2), field, before: "a", after: "b", planned, markedAt: planned ? at(3) : null });
    await change(offer, "title");
    expect(words(await roundOf(siteId, undefined, deps, at(16)))).toEqual(["helped"]);
    await change(offer, "price", true);
    expect(words(await roundOf(siteId, undefined, deps, at(16)))).toEqual(["helped"]);
    // Planned or not, it is not what the round did.
    for (const planned of [true, false]) {
      await db.delete(siteChange).where(eq(siteChange.pageId, prices));
      await change(prices, "price", planned);
      expect(words(await roundOf(siteId, undefined, deps, at(16)))).toEqual(["other_changes"]);
    }
  });

  it("get no credit when another task for the same figure was done beside the round, or another model answers", async () => {
    const { siteId, ids, add, decide, measure, visit } = await measured([TASKS[0]]);
    await decide(ids[0], "done", at(1));
    await visit("/oferta", at(5));
    await measure(at(15, "06:00"));
    const judged = async (platform?: string) => words(await roundOf(siteId, undefined, depsOf(comparison([figure("titles_fresh", "better")], ["example.com/oferta"], { models: platform ? [{ platform, then: "a", now: "b" }] : [] })), at(16)));
    // For another figure, not done, and done after the measurement.
    await decide(await add({ matter: "robots", place: "", area: "technical" }), "done", at(6));
    await decide(await add({ matter: "title", place: "/cennik" }), "dismissed", at(6));
    await decide(await add({ matter: "title", place: "/kontakt" }), "done", at(15, "12:00"));
    expect(await judged()).toEqual(["helped"]);
    // Memory moves no figure of the answers that searched.
    expect(await judged("claude_memory")).toEqual(["helped"]);
    expect(await judged("claude")).toEqual(["other_changes"]);
    await decide(await add({ matter: "reindex", place: "/cennik" }), "done", at(6));
    expect(await judged()).toEqual(["other_changes"]);
  });

  it("says before a task is done which figure it should move, its value today and when that is checked", async () => {
    const { siteId, ids, decide } = await measured([TASKS[0], TASKS[1]]);
    const deps = depsOf(comparison([figure("titles_fresh", "same")]));
    expect(await movesOf(siteId, ids[0], deps, at(1))).toEqual({ metric: "titles_fresh", question: null, today: { hits: 2, of: 10 }, checkAt: null, isRepeated: true });
    expect(await movesOf(siteId, ids[1], deps, at(1))).toMatchObject({ metric: "buying_presence", today: null });
    for (const id of ids) await decide(id, "done", at(1));
    expect(await movesOf(siteId, ids[0], deps, at(2))).toMatchObject({ checkAt: at(15, "06:00") });
    expect(await movesOf(siteId, crypto.randomUUID(), deps, at(2))).toBeNull();
  });
});

describe("[E.7] the next round", () => {
  it("opens once, with what is to be done now, and the one before keeps its verdicts", async () => {
    const { siteId, ids, decide, measure, visit, add } = await measured([TASKS[0]]);
    const later = await add({ matter: "bot_access", place: "", area: "technical" });
    expect(await startRound(siteId, 1)).toEqual({ ok: false, error: "round_changed" });
    await decide(ids[0], "done", at(1));
    await visit("/oferta", at(5));
    await measure(at(15, "06:00"));
    const deps = depsOf(comparison([figure("titles_fresh", "same")]));
    expect(await roundOf(siteId, undefined, deps, at(16))).toMatchObject({ state: "judged", next: [later], result: { previous: null } });
    vi.useFakeTimers({ toFake: ["Date"], now: at(16) });
    const pressed = await Promise.all([startRound(siteId, 1), startRound(siteId, 1)]);
    expect(pressed.filter(({ ok }) => ok)).toHaveLength(1);
    expect(pressed).toContainEqual({ ok: false, error: "round_changed" });
    expect(await roundOf(siteId, undefined, deps, at(17))).toMatchObject({ number: 2, newest: 2, state: "doing", tasks: [{ id: later, closed: null }] });
    const before = await roundOf(siteId, 1, deps, at(17));
    expect(before).toMatchObject({ number: 1, newest: 2, state: "judged", closedAt: at(16), next: [] });
    expect(words(before)).toEqual(["no_change"]);
    expect(await roundOf(siteId, 3, deps, at(17))).toBeNull();
  });

  it("is held against the measurement before it opened, and its result against point zero and the round before", async () => {
    const { siteId, zero, ids, decide, measure } = await measured([TASKS[2]]);
    await decide(ids[0], "done", at(1));
    const first = await measure(at(15, "06:00"));
    await db.update(round).set({ closedAt: at(16) });
    await db.insert(round).values({ siteId, number: 2, taskIds: ids, openedAt: at(16) });
    await decide(ids[0], "done", at(17));
    const second = await measure(at(31, "06:00"));
    const asked: string[] = [];
    const names = new Map([[zero, "zero"], [first, "first"], [second, "second"]]);
    const deps: RoundDeps = { phrases: async () => null, compare: async (_, base, id) => { asked.push(`${names.get(base)}>${names.get(id)}`); return comparison([figure("own_cited", "same")]); } };
    expect(await roundOf(siteId, undefined, deps, at(32))).toMatchObject({ number: 2, state: "judged", result: { runId: second, at: at(31, "06:00"), before: { at: at(15, "06:00"), isZero: false }, previous: { state: "ok" } } });
    expect(asked.toSorted()).toEqual(["first>second", "second>second", "zero>second"]);
    expect(await roundOf(siteId, 1, deps, at(32))).toMatchObject({ number: 1, result: { runId: first, before: { at: at(0), isZero: true }, previous: null } });
  });

  it("may start at once when every task was dismissed, and not from an empty queue", async () => {
    const { siteId, ids, decide, add } = await measured([TASKS[0]]);
    await decide(ids[0], "dismissed", at(1));
    expect(await roundOf(siteId, undefined, depsOf(), at(2))).toMatchObject({ state: "judged", result: null, next: [], tasks: [{ closed: "dismissed", verdict: null }] });
    expect(await startRound(siteId, 1)).toEqual({ ok: false, error: "round_nothing_to_do" });
    expect(await db.$count(round, eq(round.siteId, siteId))).toBe(1);
    await add({ matter: "bot_access", place: "", area: "technical" });
    expect(await startRound(siteId, 1)).toEqual({ ok: true });
  });

  it("takes a task that left the queue by itself for closed, without a verdict on it", async () => {
    const { siteId, ids } = await measured([TASKS[0]]);
    await db.update(task).set({ goneAt: at(3) }).where(eq(task.id, ids[0]));
    const view = await roundOf(siteId, undefined, depsOf(), at(4));
    expect(view).toMatchObject({ state: "judged", tasks: [{ closed: "gone", closedAt: at(3) }] });
    expect(words(view)).toEqual(["left"]);
  });
});

it("the line over time holds every measurement, says where it cannot be compared, and marks rounds, changes and another model", async () => {
  const { siteId, zero, measure } = await measured([TASKS[0]]);
  const [first, second] = [await measure(at(15)), await measure(at(29))];
  await db.insert(siteChange).values([1, 2].map(() => ({ siteId, at: at(4), field: "title" as const, before: "a", after: "b", planned: false })));
  const deps: RoundDeps = { phrases: async () => null, compare: async (_, base, id) => { expect(base).toBe(zero); return id === first ? { state: "reading_differs" } : comparison([figure("brand_presence", "same")], [], id === second ? { models: [{ platform: "chatgpt", then: "a", now: "b" }] } : {}); } };
  const whole = { value: { hits: 2, of: 10 }, then: { hits: 2, of: 10 }, pairs: { shared: 1, of: 1 }, isApart: false };
  expect(await historyOf(siteId, deps)).toEqual({
    metric: "brand_presence", zero: { hits: 2, of: 10 }, noise: 0.1,
    points: [{ runId: zero, at: at(0), ...whole }, { runId: first, at: at(15), value: null, then: null, pairs: null, isApart: false }, { runId: second, at: at(29), ...whole }],
    events: [{ kind: "round", number: 1, at: at(0, "20:00") }, { kind: "change", at: at(4), count: 2 }, { kind: "model", at: at(29), platforms: ["chatgpt"] }],
  });
  expect(await historyOf(siteId, depsOf({ state: "unread" }))).toBeNull();
});

it("[E.8] a measurement whose pairs had another share at point zero is not put beside the line of all of them", async () => {
  const { siteId, zero, measure } = await measured([TASKS[0]]);
  const cycle = await measure(at(15));
  const shown = async (then: number, now: number, of = 10, noise: number | null = 0.1) => {
    const all: FigureMoved = { ...figure("buying_presence", "same", noise), then: { hits: 5, of: 10 }, now: { hits: 5, of: 10 } };
    const deps: RoundDeps = { phrases: async () => null, compare: async (_, __, id) => comparison([id === zero ? all : { ...all, then: { hits: then, of }, now: { hits: now, of } }], [], id === cycle ? { pairs: { shared: 5, of: 10 } } : {}) };
    return (await historyOf(siteId, deps))!.points[1];
  };
  // Only the questions that always named the firm are left: no change, and not twice as much as before.
  expect(await shown(5, 5, 5)).toEqual({ runId: cycle, at: at(15), value: { hits: 5, of: 5 }, then: { hits: 5, of: 5 }, pairs: { shared: 5, of: 10 }, isApart: true });
  expect((await shown(5, 9)).isApart).toBe(false);
  expect((await shown(11, 15, 20)).isApart).toBe(false);
  // Within the noise of its own pairs, and beyond that of the line.
  expect((await shown(11, 13, 20)).isApart).toBe(true);
  expect((await shown(11, 11, 20, null)).isApart).toBe(true);
});
