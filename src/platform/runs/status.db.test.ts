import { eq, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { adminChange } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, session, user, workerReport } from "@/platform/db/schema";
import { queue } from "./queue";
import { SILENT_AFTER_MS } from "./flow";
import { type FailedJob, lastWorkerReport, queueFigures, reportWorker, retryFailedJob } from "./status";

const by = { id: "status-admin", sessionId: "status-session" };
let worker: PgBoss | undefined;

beforeAll(async () => {
  // As on a new instance: another test file may have started the queue.
  await db.execute(sql`drop schema if exists pgboss cascade`);
  const now = new Date();
  await db.insert(user).values({ id: by.id, name: "Admin", email: "status.admin@db-test.example", role: "admin", emailVerified: true, createdAt: now, updatedAt: now });
  await db.insert(session).values({ id: by.sessionId, token: "status-token", userId: by.id, expiresAt: new Date(now.getTime() + 3_600_000), updatedAt: now });
});
afterAll(async () => {
  await (await queue()).stop({ graceful: false });
  await worker?.stop({ graceful: false });
  await db.$client.end();
});

const retry = async (job: Pick<FailedJob, "queue" | "id" | "failedAt">) => adminChange(by, { password: null }, async (step) => retryFailedJob(step, await queue(), job));

it("the worker is silent once its last report is two minutes old, and before the first there is none", async () => {
  await db.delete(workerReport);
  expect(await lastWorkerReport()).toBeNull();
  const startedAt = new Date("2026-01-02T03:04:05Z");
  await reportWorker(startedAt);
  expect(await lastWorkerReport()).toMatchObject({ startedAt, silent: false });
  vi.useFakeTimers({ now: Date.now() + SILENT_AFTER_MS + 1000, toFake: ["Date"] });
  expect(await lastWorkerReport()).toMatchObject({ silent: true });
  vi.useRealTimers();
});

it("a failed job is shown by its code alone and runs again once per failure", async () => {
  // Before the worker has made its tables there is no data, which is not zero, and the web app cannot reach the queue.
  expect(await queueFigures()).toBeNull();
  vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(queue()).rejects.toThrow();
  vi.mocked(console.error).mockRestore();

  worker = new PgBoss(process.env.DATABASE_URL!);
  worker.on("error", () => {});
  await worker.start();
  await worker.createQueue("measure", { retryLimit: 0 });
  expect(await queueFigures()).toEqual({ waiting: 0, running: 0, failed: 0, recent: [] });

  const failWith = async (message: string) => {
    const id = (await worker!.send("measure", { secret: "of a client" }))!;
    await worker!.fetch("measure");
    await worker!.fail("measure", id, { message });
    return id;
  };
  await failWith("connect to db.internal failed for a@example.com");
  const id = await failWith("ProviderError (timeout)");
  await worker.send("measure", {});
  const figures = await queueFigures();
  expect(figures).toMatchObject({ waiting: 1, running: 0, failed: 2, recent: [{ queue: "measure", id, code: "ProviderError (timeout)" }, { code: "unknown" }] });
  expect(JSON.stringify(figures)).not.toMatch(/client|example/);

  const [job] = figures!.recent;
  const clicks = await Promise.all([retry(job), retry(job), retry(job)]);
  expect(clicks.filter((r) => r.ok)).toHaveLength(1);
  expect(clicks.filter((r) => !r.ok)).toEqual(Array(2).fill({ ok: false, error: "job_gone" }));
  expect(await queueFigures()).toMatchObject({ waiting: 2, failed: 1 });
  expect(await db.select({ detail: accountEvent.detail }).from(accountEvent).where(eq(accountEvent.type, "job_retried"))).toEqual([{ detail: `measure ${id}` }]);
});

it("jobs of the queue itself are neither shown nor started again", async () => {
  await worker!.createQueue("__pgboss__test").catch(() => {});
  expect((await queueFigures())!.recent.every((job) => !job.queue.startsWith("__"))).toBe(true);
  expect(await retry({ queue: "__pgboss__send-it", id: crypto.randomUUID(), failedAt: new Date().toISOString() })).toEqual({ ok: false, error: "job_gone" });
});
