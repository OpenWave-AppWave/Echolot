import { eq } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { answered } from "@/test/answered";
import { db } from "./client";
import { comparedRuns } from "./measured-runs";
import { answer, run, type RunKind, type RunStatus, site } from "./schema";

afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

it("a comparison takes point zero and the repeated measurements that ended with answers, the newest and the one before", async () => {
  const { siteId, runId: trial, ids } = await answered([{ text: "Polecam Serwis Kowalski." }]);
  const [{ questionId }] = await db.select({ questionId: answer.questionId }).from(answer).where(eq(answer.id, ids[0]));
  const measured = async (kind: RunKind, day: number, status: RunStatus = "done", hasAnswer = true) => {
    const [{ id }] = await db.insert(run).values({ siteId, kind, status, createdAt: new Date(Date.UTC(2026, 11, day)) }).returning();
    if (hasAnswer) await db.insert(answer).values({ siteId, runId: id, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Polecam Serwis Kowalski.", language: "pl", answeredAt: new Date() });
    return id;
  };
  expect(trial).toBeTruthy();
  expect(await comparedRuns(siteId)).toBeNull();
  const zero = await measured("point_zero", 1);
  expect(await comparedRuns(siteId)).toMatchObject({ zero: { id: zero }, newest: null, previous: null });
  const first = await measured("cycle", 10, "partial");
  // One that runs, failed or came back empty hides nothing.
  await measured("cycle", 20, "running");
  await measured("cycle", 21, "failed");
  await measured("cycle", 22, "done", false);
  expect(await comparedRuns(siteId)).toMatchObject({ zero: { id: zero }, newest: { id: first }, previous: null });
  const second = await measured("cycle", 25);
  expect(await comparedRuns(siteId)).toMatchObject({ newest: { id: second }, previous: { id: first } });
});
