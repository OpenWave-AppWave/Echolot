import { afterAll, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { modelCall, providerCall, run, runStep } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { runJobsOf } from "./costs";

afterAll(() => db.$client.end());

it("[U.5] the cost of a run by job keeps the providers apart, counts tokens and says how many calls nobody knows the cost of", async () => {
  const { id: siteId } = await newSite("jobs.example");
  const [one, other] = await db.insert(run).values([{ siteId, kind: "trial", status: "done" }, { siteId, kind: "cycle", status: "done" }]).returning();
  const [asks, reads, elsewhere] = await db.insert(runStep).values([
    { runId: one.id, position: 0, key: "ask_chatgpt", platform: "ChatGPT", provider: "dataforseo" },
    { runId: one.id, position: 1, key: "read_answers", provider: "openrouter" },
    { runId: other.id, position: 0, key: "read_answers", provider: "openrouter" },
  ]).returning();
  const now = new Date();
  const order = { siteId, runStepId: asks.id, endpoint: "chat_gpt/llm_scraper/task_post", mode: "live", shared: false, settledAt: now } as const;
  await db.insert(providerCall).values([{ ...order, unit: "1", state: "done", cost: "0.004", readAt: now }, { ...order, unit: "2", state: "unknown" }, { ...order, unit: "3", state: "released" }]);
  const call = { siteId, runStepId: reads.id, modelAsked: "example/reader", modelReturned: "example/reader", promptVersion: 1, state: "done", settledAt: now } as const;
  await db.insert(modelCall).values([
    // As the version before this one stored it: no tokens of the cache.
    { ...call, job: "read_answer", unit: "1", tokensIn: 1000, tokensOut: 100, cost: "0.01" },
    { ...call, job: "sort_questions", unit: "2", tokensIn: 500, tokensOut: 50, tokensCached: 400, cost: "0.002" },
    { ...call, job: "sort_questions", unit: "3", state: "failed", cost: "0" },
    { ...call, job: "sort_questions", unit: "4", state: "unknown" },
    { ...call, job: "read_answer", unit: "1", runStepId: elsewhere.id, tokensIn: 7, tokensOut: 7, tokensCached: 0, cost: "5" },
  ]);
  const jobs = await runJobsOf([one.id]);
  expect(jobs).toHaveLength(3);
  expect(jobs).toEqual(expect.arrayContaining([
    { runId: one.id, provider: "dataforseo", job: "ask_chatgpt", platform: "ChatGPT", calls: 2, cost: { sum: 0.004, unknown: 1 }, tokens: null },
    { runId: one.id, provider: "openrouter", job: "read_answer", platform: null, calls: 1, cost: { sum: 0.01, unknown: 0 }, tokens: { in: { sum: 1000, unknown: 0 }, out: { sum: 100, unknown: 0 }, cached: { sum: null, unknown: 1 } } },
    { runId: one.id, provider: "openrouter", job: "sort_questions", platform: null, calls: 3, cost: { sum: 0.002, unknown: 1 }, tokens: { in: { sum: 500, unknown: 1 }, out: { sum: 50, unknown: 1 }, cached: { sum: 400, unknown: 1 } } },
  ]));
});
