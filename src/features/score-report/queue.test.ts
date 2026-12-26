import { describe, expect, it } from "vitest";
import { doNow, isQuickWin, queueOf, type QueueTask, whyFirst } from "./queue";
import type { Points, StagePoints } from "./rubric";

const stages = (...points: (Points | null)[]): StagePoints[] => points.map((one, i) => ({ stage: (i + 1) as StagePoints["stage"], points: one, verdict: one === null ? null : "partial", decided: [], missing: [], unread: [] }));
const reason = (code: string, details: Record<string, unknown> = {}) => ({ code, stage: 3, details, evidence: "confirmed", tool: "read_website", measuredAt: "2026-12-24T10:00:00Z", rawResponseId: null });
const task = (matter: string, more: Partial<QueueTask> = {}): QueueTask => ({ matter, place: "", stage: 3, strength: "medium", impact: 2, effort: "m", isGuess: false, reasons: [reason(matter)], state: "open", ...more });
const names = (tasks: { matter: string }[]) => tasks.map(({ matter }) => matter);
const around = (points = stages(2, 1, 2, 2, 2), citedOn = 0) => ({ stages: points, citedOn });
const order = (tasks: QueueTask[], where = around()) => names(queueOf(tasks, where));

describe("[W8b] the order of the queue", () => {
  it("quick wins, then the bottleneck, then impact from the highest, then effort from the lowest", () => {
    const tasks = [task("dear", { impact: 3, effort: "l" }), task("cheaper", { impact: 3, effort: "m" }), task("small", { impact: 1, effort: "s" }), task("narrow", { stage: 2, impact: 1, effort: "l" }), task("quick", { stage: 5, effort: "s" })];
    expect(order(tasks)).toEqual(["quick", "narrow", "cheaper", "dear", "small"]);
    // While a stage was not read nobody knows the bottleneck, and its key is passed over.
    expect(order(tasks, around(stages(2, 1, null, 2, 2)))).toEqual(["quick", "cheaper", "dear", "small", "narrow"]);
  });
  it("then more reasons, then what was measured before a guess, then always the same order", () => {
    expect(order([task("guess", { isGuess: true }), task("b"), task("a"), task("more", { reasons: [reason("x"), reason("y")] })])).toEqual(["more", "a", "b", "guess"]);
  });
  it("[R.3] a cheap one never stands above a strong one, however quick it is", () => {
    const cheap = task("cheap", { strength: "cheap", impact: 3, effort: "s", stage: 2, state: "accepted" });
    const strong = task("strong", { strength: "strong", impact: 1, effort: "l", stage: 5 });
    expect(order([cheap, strong])).toEqual(["strong", "cheap"]);
    expect(names(doNow([cheap, strong], around()).now)).toEqual(["strong", "cheap"]);
  });
  it("[T.3] questions stand by demand, then by how often nobody is recommended", () => {
    const topic = (matter: string, demand: number | null, hits: number) => task(matter, { stage: 5, reasons: [reason("question_unanswered", { demand, vacant: { hits, of: 3 } })] });
    expect(order([topic("unknown", null, 3), topic("rare", 10, 3), topic("asked", 90, 0), topic("vacant", 90, 2)])).toEqual(["vacant", "asked", "rare", "unknown"]);
  });
  it("structured data wait behind the prices of the same page and are no quick win before", () => {
    const data = task("data_broken", { place: "/oferta", impact: 3, effort: "s", stage: 4 });
    const facts = task("offer_numbers", { place: "/oferta", impact: 3, effort: "m", stage: 5, reasons: [reason("no_numbers")] });
    const elements = (missing: string) => task("offer_elements", { place: "/oferta", impact: 1, effort: "l", stage: 5, reasons: [reason("page_elements", { elements: [missing] })] });
    expect(order([data, facts, task("other")])).toEqual(["offer_numbers", "data_broken", "other"]);
    expect(order([data, elements("price"), task("other")])).toEqual(["other", "offer_elements", "data_broken"]);
    expect(order([data, elements("contact"), task("other")])[0]).toBe("data_broken");
    expect(order([{ ...data, place: "/inna" }, facts])).toEqual(["data_broken", "offer_numbers"]);
  });
});

describe("[O.9] assistants that cite the website are let in already", () => {
  const bots = task("bot_access", { strength: "strong", impact: 3, effort: "s" });
  it("a fix for bots does not stand first when two platforms cite the website", () => {
    const tasks = [bots, task("title"), task("cheap", { strength: "cheap" })];
    expect(order(tasks, around(undefined, 1))[0]).toBe("bot_access");
    expect(order(tasks, around(undefined, 2))).toEqual(["title", "bot_access", "cheap"]);
    expect(names(doNow([{ ...bots, state: "accepted" }, task("title")], around(undefined, 2)).now)).toEqual(["title", "bot_access"]);
  });
  it("it gives way only to a task that is not cheap, and stays when it is alone", () => {
    expect(order([bots, task("cheap", { strength: "cheap" })], around(undefined, 2))[0]).toBe("bot_access");
    expect(order([bots], around(undefined, 2))).toEqual(["bot_access"]);
  });
});

describe("[W8b] do now", () => {
  const many = Array.from({ length: 20 }, (_, i) => task(`task_${String(i).padStart(2, "0")}`));
  it("shows three of twenty, and the next one only when one is gone", () => {
    const { now, rest } = doNow(many, around());
    expect([names(now), rest.length]).toEqual([["task_00", "task_01", "task_02"], 17]);
    expect(names(doNow(many.slice(1), around()).now)).toEqual(["task_01", "task_02", "task_03"]);
  });
  it("what somebody accepted stands first", () => expect(names(doNow([...many, task("mine", { state: "accepted", impact: 1, effort: "l" })], around()).now)).toEqual(["mine", "task_00", "task_01"]));
  it("[R.11] with 0 points at stage 1 or 3 work on stages 4 and 5 waits, and the screen can say why", () => {
    const tasks = [task("late", { stage: 5, effort: "s", impact: 3 }), task("accepted_late", { stage: 4, state: "accepted" }), task("first"), task("outside", { stage: null })];
    const shut = stages(2, 1, 0, 2, 2);
    expect(isQuickWin(tasks[0], shut)).toBe(false);
    const result = doNow(tasks, around(shut));
    expect([names(result.now), names(result.waiting), result.isShut]).toEqual([["first", "outside"], ["late", "accepted_late"], true]);
    expect(doNow(tasks, around(stages(2, 0, 1, 2, 2)))).toMatchObject({ waiting: [], isShut: false });
  });
  it("is empty without findings", () => expect(doNow([], around(undefined, 2))).toEqual({ now: [], rest: [], waiting: [], isShut: false }));
});

describe("why the first one is first", () => {
  const points = stages(2, 1, 2, 2, 2);
  const two = [reason("x"), reason("y")];
  const searched = (demand: number) => [reason("question_unanswered", { demand })];
  const why = (one: Partial<QueueTask>, next: Partial<QueueTask> = {}) => whyFirst(task("a", one), task("b", next), points);
  it("says the first key in which it beats the next one", () => {
    const all = { stage: 2 as const, effort: "s" as const, reasons: two, state: "accepted" as const };
    expect(why(all)).toEqual({ key: "accepted" });
    expect(why({ ...all, state: "open" })).toEqual({ key: "quickWin" });
    expect(why({ stage: 2, reasons: two })).toEqual({ key: "bottleneck", stage: 2 });
    expect(why({ impact: 3, reasons: two }, { reasons: [...two, reason("z")] })).toEqual({ key: "impact" });
    expect(why({ effort: "s", impact: 1 }, { impact: 1, effort: "l", reasons: two })).toEqual({ key: "effort" });
    expect(why({ reasons: two })).toEqual({ key: "confirmations", count: 2 });
    expect(why({ reasons: searched(900) }, { reasons: searched(10) })).toEqual({ key: "demand", count: 900 });
  });
  it("says nothing without a next one, without a difference, or when another rule put it there", () => {
    expect(whyFirst(task("a", { state: "accepted" }), undefined, points)).toBeNull();
    expect(why({})).toBeNull();
    // The next one has the larger effect: bots that yielded, or data that wait for their page.
    expect(why({ reasons: two }, { impact: 3 })).toBeNull();
    expect(why({ reasons: two }, { strength: "cheap" })).toBeNull();
    expect(why({ isGuess: true, reasons: searched(90) }, { reasons: searched(10) })).toBeNull();
  });
});
