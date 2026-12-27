import { expect, it } from "vitest";
import { type FlowFacts, flowRows } from "@/platform/runs/flow";
import { mapRows } from "./map";

const now = new Date("2026-12-28T06:00:00Z");
const step = (id: string, key: string, status: "queued" | "running" | "done") => ({ id, key, platform: null, status, done: 1, total: 3, usualGapMs: null, errorCode: null, startedAt: now, lastEventAt: now });
const rows = (values: Partial<FlowFacts>) => flowRows({ workerSeenAt: now, sources: [], runs: [], plans: [], repeats: false, ...values }, now);

it("[S.1] shows what exists and nothing else", () => {
  expect(mapRows(rows({}))).toEqual({ sources: [], work: [], results: [] });
  const map = mapRows(rows({ runs: [{ id: "r", kind: "test", status: "running", steps: [step("a", "test_read", "done"), step("b", "test_ask", "running"), step("c", "test_count", "queued")] }] }));
  expect(map.sources.map(({ id, row }) => `${id} ${row.state}`)).toEqual(["site done", "assistants live"]);
  expect(map.work.map(({ id, row, stepIds }) => `${id} ${row.state} ${stepIds}`)).toEqual(["collect live a,b", "count waiting c"]);
  expect(map.results).toEqual([{ id: "choice", restsOn: ["assistants"] }, { id: "fetch", restsOn: ["site"] }, { id: "understanding", restsOn: ["site"] }, { id: "citation", restsOn: ["site", "assistants"] }]);
});

it("[S.1] the assistants open into every platform a run asks, and one that is not asked by design needs nobody", () => {
  const steps = [step("a", "ask_chatgpt", "running"), { ...step("b", "ask_gemini", "done"), done: 0, total: null, errorCode: "place_not_supported" }];
  const [assistants] = mapRows(rows({ runs: [{ id: "r", kind: "trial", status: "running", steps }] })).sources;
  expect(assistants).toMatchObject({ id: "assistants", row: { id: "a", state: "live" }, all: [{ id: "a" }, { id: "b", state: "done", code: "place_not_supported" }] });
});

it("an old failure gives way to a newer run of the same source", () => {
  const failed = { id: "old", kind: "trial" as const, status: "partial" as const, steps: [{ ...step("a", "test_ask", "done"), status: "failed" as const, errorCode: "timeout" }] };
  const newer = { id: "new", kind: "cycle" as const, status: "done" as const, steps: [step("b", "test_ask", "done")] };
  expect(mapRows(rows({ runs: [newer, failed] })).sources).toMatchObject([{ id: "assistants", row: { id: "b", state: "done" }, stepIds: ["b"] }]);
  expect(mapRows(rows({ runs: [failed, newer] })).sources).toMatchObject([{ row: { id: "a", state: "attention" } }]);
});

it("a trouble with the market is not hidden by a newer run that did other work", () => {
  const market = { id: "old", kind: "recognition" as const, status: "partial" as const, steps: [{ ...step("a", "read_market", "done"), status: "failed" as const, errorCode: "timeout" }] };
  const questions = { id: "new", kind: "questions" as const, status: "done" as const, steps: [step("b", "read_demand", "done")] };
  expect(mapRows(rows({ runs: [questions, market] })).sources).toMatchObject([{ id: "google", row: { id: "a", state: "attention" } }]);
});

it("[S.2] the map, the sentence and the list speak of the same row", () => {
  const all = rows({ sources: [{ kind: "gsc", state: "needs_attention", lastSuccessAt: null, lastErrorCode: "timeout" }] });
  expect(mapRows(all)).toMatchObject({ sources: [{ id: "gsc", row: { state: "attention" } }], results: [{ id: "index", restsOn: ["gsc"] }] });
  expect(mapRows(all).sources[0].row).toBe(all[0]);
});

it("[S.1] a reading of Google stands on its two sources, and a source it passed over is not told as done", () => {
  const steps = [step("a", "read_search", "running"), { ...step("b", "read_analytics", "done"), done: 0, total: null, errorCode: "not_connected" }];
  const map = mapRows(rows({ sources: [{ kind: "ga4", state: "skipped", lastSuccessAt: null, lastErrorCode: null }], runs: [{ id: "g", kind: "google", status: "running", steps }] }));
  expect(map.sources.map(({ id, row }) => `${id} ${row.state}`)).toEqual(["gsc live", "ga4 off"]);
  expect(map.work.map(({ id, stepIds }) => `${id} ${stepIds}`)).toEqual(["collect a"]);
});
