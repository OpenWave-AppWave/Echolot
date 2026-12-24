import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { question, questionSet, run, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { startAuditAction } from "./audit";

const now = vi.hoisted(() => ({ member: null as string | null, queue: null as unknown }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({
  requireMember: async () => {
    if (!now.member) throw new Error("signed out");
    return { user: { id: now.member } };
  },
}));
vi.mock("@/platform/runs/queue", () => ({ queue: async () => now.queue ?? Promise.reject(new Error("no queue")) }));

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue("run-point-zero");
});
beforeEach(async () => {
  await db.delete(site);
  Object.assign(now, { member: await newMember(), queue: boss });
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.delete(site);
  await db.$client.end();
});

/** A site with as many approved versions of its questions, and a draft after them. */
async function ready(approved = 1, confirmedAt: Date | null = new Date()) {
  const by = now.member!;
  const { id: siteId } = await newSite("example.com", { confirmedAt, confirmedBy: confirmedAt && by });
  const sets: string[] = [];
  for (let version = 1; version <= approved + 1; version++) {
    const [{ id }] = await db.insert(questionSet).values({ siteId, version }).returning();
    await db.insert(question).values(await asked(siteId, id, 1, `Pytanie ${version}?`));
    if (version <= approved) await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, id));
    sets.push(id);
  }
  return { siteId, sets };
}
const refused = (error: string) => ({ ok: false, error });

it("[E.3] starts point zero with the newest approved questions, once", async () => {
  const { siteId, sets } = await ready(2);
  expect(await startAuditAction(siteId)).toEqual({ ok: true });
  expect(await db.select({ kind: run.kind, questionSetId: run.questionSetId }).from(run)).toEqual([{ kind: "point_zero", questionSetId: sets[1] }]);
  expect(await startAuditAction(siteId)).toEqual(refused("already_measured"));
  await db.update(run).set({ status: "done" });
  expect(await startAuditAction(siteId)).toEqual(refused("already_measured"));
  expect(await db.$count(run)).toBe(1);
});

it("nobody who is signed out starts it", async () => {
  const { siteId } = await ready();
  now.member = null;
  await expect(startAuditAction(siteId)).rejects.toThrow("signed out");
  expect(await db.$count(run)).toBe(0);
});

it("refuses what is no site, a profile nobody confirmed, questions nobody approved, and a queue that does not answer", async () => {
  expect(await startAuditAction("not an id")).toEqual(refused("site_gone"));
  expect(await startAuditAction(crypto.randomUUID())).toEqual(refused("site_gone"));
  expect(await startAuditAction((await ready(1, null)).siteId)).toEqual(refused("profile_not_confirmed"));
  await db.delete(site);
  expect(await startAuditAction((await ready(0)).siteId)).toEqual(refused("questions_not_approved"));
  await db.delete(site);
  now.queue = null;
  expect(await startAuditAction((await ready()).siteId)).toEqual(refused("queue_unavailable"));
  expect(await db.$count(run)).toBe(0);
});

it("a member starts paid runs only so often in an hour", async () => {
  const gone = crypto.randomUUID();
  for (let i = 0; i < 20; i++) expect(await startAuditAction(gone)).toEqual(refused("site_gone"));
  expect(await startAuditAction(gone)).toEqual(refused("too_many_attempts"));
});
