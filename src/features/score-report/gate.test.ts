import { describe, expect, it } from "vitest";
import { GATE_METRICS, GATE_REASONS, type GateInput, gateOf } from "./gate";
import type { StagePoints } from "./rubric";

const AT = new Date("2026-12-24T10:00:00Z");
const stage = (number: 1 | 2 | 3 | 4 | 5): StagePoints => ({ stage: number, points: 2, verdict: "partial", decided: [{ code: "title", state: "wrong", details: {}, routes: [], rawId: "raw" }], missing: ["title"], unread: [] });
const reason = { code: "title", stage: 3, details: {}, evidence: "confirmed", tool: "read_website", measuredAt: AT.toISOString(), rawResponseId: "raw" };
const metric = { of: 30, at: AT, parameters: { country: "PL" }, excuse: null };
const whole = (more: Partial<GateInput> = {}): GateInput => ({
  stages: ([1, 2, 3, 4, 5] as const).map(stage),
  metrics: Object.fromEntries(GATE_METRICS.map((name) => [name, metric])) as unknown as GateInput["metrics"],
  answers: { valid: 40, read: 40 }, sources: { all: 12, untyped: 0 },
  tasks: [{ stage: 3, impact: 2, effort: "s", phase: "F5", reasons: [reason] }],
  notChecked: ["bing_current"], claims: [{ evidence: "confirmed" }, { evidence: "needs_access" }], questions: { approvedAt: AT, count: 18 }, ...more,
});
const replaced = (one: Partial<StagePoints>) => whole({ stages: whole().stages.map((each) => (each.stage === 4 ? { ...each, ...one } : each)) });

describe("[W8.G] [F1.G] the last gate of a run", () => {
  it("lets a whole run pass", () => expect(gateOf(whole())).toEqual([]));
  it("names the stage without a word, points or evidence", () => {
    expect(gateOf(replaced({ verdict: null, points: null, decided: [] }))).toEqual(["stage_4_verdict", "stage_4_evidence", "score", "bottleneck"]);
    expect(gateOf(replaced({ decided: [] }))).toEqual(["stage_4_evidence"]);
    expect(gateOf(whole({ stages: [] }))).toHaveLength(12);
  });
  it("wants seven figures with a date and parameters, or a reason why one cannot exist", () => {
    const with_ = (more: Partial<GateInput["metrics"]["own_cited"]>) => gateOf(whole({ metrics: { ...whole().metrics, share_of_voice: { ...metric, ...more } } }));
    for (const more of [{ of: 0 }, { at: null }, { parameters: null }, { parameters: {} }]) expect(with_(more)).toEqual(["metric_share_of_voice"]);
    expect(with_({ of: 0, at: null, excuse: "no_competitors" })).toEqual([]);
  });
  it.each<[string, Partial<GateInput>]>([
    ["facts", { answers: { valid: 40, read: 39 } }], ["facts", { answers: { valid: 0, read: 0 } }],
    ["sources", { sources: null }], ["sources", { sources: { all: 12, untyped: 1 } }],
    ["tasks", { tasks: [{ ...whole().tasks[0], reasons: [] }] }], ["tasks", { tasks: [{ ...whole().tasks[0], stage: null }] }], ["tasks", { tasks: [{ ...whole().tasks[0], phase: "" }] }], ["tasks", { tasks: [{ ...whole().tasks[0], reasons: [{ ...reason, tool: null }] }] }],
    ["not_checked", { notChecked: [] }], ["labels", { claims: [{ evidence: null }] }],
    ["questions", { questions: null }], ["questions", { questions: { approvedAt: null, count: 18 } }],
  ])("[R.9] names what is missing: %s", (missing, more) => expect(gateOf(whole(more))).toEqual([missing]));
  it("a wrong fact from outside the website belongs to no stage, and its task is whole", () => expect(gateOf(whole({ tasks: [{ ...whole().tasks[0], stage: null, reasons: [{ ...reason, stage: null }] }] }))).toEqual([]));
  it("says nothing but what is on its list, each thing once", () => expect(new Set(GATE_REASONS).size).toBe(GATE_REASONS.length));
});
