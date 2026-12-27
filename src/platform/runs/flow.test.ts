import { describe, expect, it } from "vitest";
import { type FlowFacts, flowRows, flowSignature, leadingRow, needsPerson, urgency } from "./flow";

const now = new Date("2026-12-28T06:00:00Z");
const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000);
type Step = FlowFacts["runs"][number]["steps"][number];
const step = (id: string, values: Partial<Step> = {}): Step => ({ id, key: id, platform: null, status: "running", done: 1, total: 3, usualGapMs: null, errorCode: null, startedAt: ago(60), lastEventAt: ago(5), ...values });
const run = (status: FlowFacts["runs"][number]["status"], steps: Step[], kind: FlowFacts["runs"][number]["kind"] = "trial") => ({ id: `run-${kind}`, kind, status, steps });
const facts = (values: Partial<FlowFacts> = {}): FlowFacts => ({ workerSeenAt: ago(20), sources: [], runs: [], plans: [], repeats: false, ...values });
const states = (values: Partial<FlowFacts>) => Object.fromEntries(flowRows(facts(values), now).map(({ id, state }) => [id, state]));
const lead = (values: Partial<FlowFacts>, at = now) => leadingRow(flowRows(facts(values), at));
const plan = { kind: "cycle" as const, startsAt: new Date("2027-01-04T06:00:00Z") };

it("[S.1] every source, every step of the newest runs and the planned run has a row; nothing else has", () => {
  expect(states({})).toEqual({});
  expect(
    states({
      sources: [{ kind: "gsc", state: "connected", lastSuccessAt: ago(100), lastErrorCode: null }, { kind: "bing", state: "not_connected", lastSuccessAt: null, lastErrorCode: null }, { kind: "ga4", state: "needs_attention", lastSuccessAt: null, lastErrorCode: "signed_out" }],
      runs: [run("running", [step("read", { status: "done" }), step("ask"), step("count", { status: "queued" })])],
      plans: [plan],
    }),
  ).toEqual({ gsc: "done", bing: "off", ga4: "attention", read: "done", ask: "live", count: "waiting", "plan-cycle": "waiting" });
});

describe("[S.2] longer than usual", () => {
  const slow = (seconds: number, usualGapMs: number | null) => states({ runs: [run("running", [step("ask", { lastEventAt: ago(seconds), usualGapMs })])] }).ask;
  it("after twice the usual time without an event, not at it", () => {
    expect([slow(20, 10_000), slow(20.1, 10_000)]).toEqual(["live", "late"]);
  });
  it("never in a first run, however long it takes", () => expect(slow(86_400, null)).toBe("live"));
  it("counts from the start of a step that has no event yet", () => {
    expect(states({ runs: [run("running", [step("ask", { startedAt: ago(30), lastEventAt: null, usualGapMs: 10_000 })])] }).ask).toBe("late");
  });
  it("the row, the sentence and the order of the list say the same", () => {
    const rows = flowRows(facts({ runs: [run("running", [step("ask", { lastEventAt: ago(840), usualGapMs: 10_000 })])], plans: [plan] }), now);
    expect(leadingRow(rows)).toBe(rows[0]);
    expect(rows[0]).toMatchObject({ state: "late", at: ago(840) });
    expect(urgency(rows)).toBeLessThan(urgency(flowRows(facts({ plans: [plan] }), now)));
  });
});

it("[S.3] a paused provider and a failed step need a person and carry the reason", () => {
  // A step that failed while others go on: nobody can do anything yet, but the reason is there.
  const rows = flowRows(facts({ runs: [run("running", [step("read", { status: "failed", errorCode: "timeout" }), step("ask")])] }), now);
  expect(rows).toMatchObject([{ id: "read", state: "waiting", code: "timeout" }, { id: "ask", state: "live" }]);
  expect(needsPerson(rows)).toBeNull();
  for (const status of ["waiting", "failed"] as const) {
    const rows = flowRows(facts({ runs: [run(status === "waiting" ? "waiting" : "partial", [step("ask", { status, errorCode: "no_balance" }), step("read", { status: "done" })])] }), now);
    expect(needsPerson(rows)).toMatchObject({ id: "ask", state: "attention", code: "no_balance" });
    expect(leadingRow(rows)).toBe(needsPerson(rows));
  }
});

it("[S.3] a step whose provider asks for time does not claim to work, and the sentence speaks about it", () => {
  const rows = flowRows(facts({ runs: [run("running", [step("ask", { errorCode: "too_many" }), step("count", { status: "queued" })])], plans: [plan] }), now);
  expect(rows[0]).toMatchObject({ id: "ask", state: "waiting", held: true, code: "too_many" });
  expect(rows.some(({ state }) => state === "live")).toBe(false);
  expect(leadingRow(rows)).toBe(rows[0]);
});

it("[U.5] a step at the limit needs a person until the limit is raised, and then goes on by itself", () => {
  const row = (errorCode: string) => flowRows(facts({ runs: [run("waiting", [step("read_answers", { status: "waiting", errorCode })])] }), now);
  expect(row("reading_limit")).toMatchObject([{ state: "attention", paused: true, held: false }]);
  expect(row("limit_raised")).toMatchObject([{ state: "waiting", paused: false, held: true }]);
  expect(needsPerson(row("limit_raised"))).toBeNull();
  expect(leadingRow(row("limit_raised"))).toMatchObject({ id: "read_answers" });
});

it("[S.3] a run that broke while a provider was paused can be started again", () => {
  const row = (status: "waiting" | "failed") => flowRows(facts({ runs: [run(status, [step("ask", { status: "waiting", errorCode: "no_balance" })])] }), now)[0];
  expect(row("waiting")).toMatchObject({ state: "attention", paused: true, ended: false });
  expect(row("failed")).toMatchObject({ state: "attention", paused: false, ended: true });
});

it("[S.6] nothing works while the worker is silent, and the sentence says since when", () => {
  const runs = [run("running", [step("ask")])];
  expect(states({ runs, workerSeenAt: ago(119) })).toEqual({ ask: "live" });
  expect(states({ runs, workerSeenAt: ago(120) })).toEqual({ worker: "attention", ask: "waiting", "run-trial": "waiting" });
  expect(lead({ runs, workerSeenAt: ago(300) })).toMatchObject({ kind: "worker", since: ago(300) });
  expect(lead({ runs, workerSeenAt: null })).toMatchObject({ kind: "worker", since: null });
});

it("the count is what is stored, whatever the job is doing", () => {
  expect(lead({ runs: [run("running", [step("ask", { done: 31, total: 72 })])] })).toMatchObject({ done: 31, total: 72 });
});

describe("the sentence", () => {
  const source = { kind: "gsc" as const, state: "needs_attention" as const, lastSuccessAt: null, lastErrorCode: "signed_out" };
  it("speaks of the running work, then of what needs a person, then of the next run", () => {
    const busy = facts({ sources: [source], runs: [run("running", [step("ask")])], plans: [plan] });
    expect(leadingRow(flowRows(busy, now))).toMatchObject({ kind: "step", state: "live" });
    expect(needsPerson(flowRows(busy, now))).toMatchObject({ kind: "source" });
    expect(lead({ sources: [source], plans: [plan] })).toMatchObject({ kind: "source", code: "signed_out" });
    expect(lead({ runs: [run("done", [step("ask", { status: "done" })])], plans: [plan] })).toMatchObject({ kind: "plan", at: plan.startsAt });
    expect(lead({ runs: [run("done", [step("ask", { status: "done" })])] })).toBeNull();
  });
  it("names the earliest of several planned runs", () => {
    expect(lead({ plans: [plan, { kind: "monthly", startsAt: ago(-60) }] })).toMatchObject({ runKind: "monthly" });
  });
  it("speaks of a run that waits in the queue, and of one that broke before a step could say why", () => {
    expect(lead({ runs: [run("queued", [])], plans: [plan] })).toMatchObject({ kind: "run", state: "waiting" });
    expect(states({ runs: [run("failed", [step("read", { status: "done" }), step("ask", { status: "queued", startedAt: null })])] })).toEqual({ "run-trial": "attention", read: "done" });
    // One that had begun keeps its row, its results and says that it was cut off.
    expect(flowRows(facts({ runs: [run("failed", [step("read", { status: "done" }), step("ask", { status: "queued" })])] }), now)).toMatchObject([{ id: "read", state: "done", code: null }, { id: "ask", state: "attention", done: 1, code: "interrupted", ended: true }]);
  });
});

it("the signature changes with a state, a count and a minute of delay, not with every second", () => {
  const signed = (seconds: number, at = now) => flowSignature(flowRows(facts({ workerSeenAt: at, runs: [run("running", [step("ask", { lastEventAt: ago(seconds), usualGapMs: 10_000 })])] }), at), at, "Europe/Warsaw");
  expect(signed(5)).toBe(signed(9));
  expect(signed(5)).not.toBe(signed(65));
  expect(signed(65)).toBe(signed(100));
  expect(signed(65)).not.toBe(signed(125));
});

it("the signature also changes with a new reason, a moved plan, the time left and a new day", () => {
  const signed = (values: Partial<FlowFacts>, at = now) => flowSignature(flowRows(facts({ workerSeenAt: at, ...values }), at), at, "Europe/Warsaw");
  const source = (lastErrorCode: string, lastSuccessAt: Date) => ({ sources: [{ kind: "gsc" as const, state: "needs_attention" as const, lastErrorCode, lastSuccessAt }] });
  expect(signed(source("timeout", now))).not.toBe(signed(source("signed_out", now)));
  expect(signed(source("timeout", now))).not.toBe(signed(source("timeout", ago(60))));
  const due = (seconds: number) => signed({ plans: [{ kind: "cycle", startsAt: ago(-seconds) }] });
  expect(due(3 * 86_400)).not.toBe(due(4 * 86_400));
  const later = (seconds: number, plan: Date) => signed({ plans: [{ kind: "cycle", startsAt: plan }] }, ago(-seconds));
  expect(later(0, ago(-200))).not.toBe(later(61, ago(-200)));
  expect(later(199, ago(-200))).not.toBe(later(200, ago(-200)));
  // Midnight in Warsaw is 23:00 UTC.
  expect(signed({}, new Date("2026-12-28T22:59:00Z"))).not.toBe(signed({}, new Date("2026-12-28T23:00:00Z")));
});

it("[E.3] a point zero that did not fail is not started again, nor is a trial once there is one", () => {
  const again = (...runs: FlowFacts["runs"]) => flowRows(facts({ runs }), now).map((row) => "again" in row && row.again);
  const failed = [step("ask", { status: "failed" })];
  expect(again(run("partial", failed))).toEqual([true]);
  expect(again(run("failed", failed, "point_zero"), run("partial", failed))).toEqual([true, true]);
  expect(again(run("partial", failed, "point_zero"), run("partial", failed), run("partial", failed, "recognition"))).toEqual([false, false, true]);
  expect(again(run("running", [step("ask")], "point_zero"))).toEqual([false]);
});

it("[F9.r] a cycle is offered again only while the measurement repeats itself", () => {
  const again = (repeats: boolean) => flowRows(facts({ repeats, runs: [run("partial", [step("ask", { status: "failed" })], "cycle")] }), now).map((row) => "again" in row && row.again);
  expect([again(true), again(false)]).toEqual([[true], [false]]);
});

it("[E.3] what a point zero did not get asks nobody to act, and says what is missing", () => {
  const steps = [step("ask", { status: "failed", errorCode: "no_balance" }), step("read", { status: "queued", startedAt: null })];
  const rows = flowRows(facts({ runs: [run("partial", steps, "point_zero")] }), now);
  expect(rows).toMatchObject([{ state: "done", missed: true, code: "no_balance" }]);
  expect(needsPerson(rows)).toBeNull();
  expect(needsPerson(flowRows(facts({ runs: [run("failed", steps, "point_zero")] }), now))).toMatchObject({ missed: false });
});
