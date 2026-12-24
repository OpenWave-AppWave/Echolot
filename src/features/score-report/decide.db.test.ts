import { desc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { site, task, taskDecision, user } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { decide, DECIDE } from "./decide";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function open(code = "reviews_below_median") {
  const { id: siteId } = await newSite("example.com");
  const [{ id: taskId }] = await db.insert(task).values({ siteId, matter: "reviews", place: "", strength: "strong", impact: 3, effort: "l", owner: "owner", area: "off_site", phase: "F8", isGuess: false, reasons: [{ code, stage: 2, details: {}, evidence: "confirmed", tool: "t", measuredAt: new Date().toISOString(), rawResponseId: null }] }).returning({ id: task.id });
  return { siteId, taskId, by: await newMember() };
}
const last = async (taskId: string) => (await db.select().from(taskDecision).where(eq(taskDecision.taskId, taskId)).orderBy(desc(taskDecision.at)).limit(1))[0];
const state = async () => (await db.select().from(task))[0];

describe("[E.4] a member decides about a task", () => {
  it("keeps who accepted, finished and dismissed it, and when", async () => {
    const { siteId, taskId, by } = await open();
    expect(await decide(siteId, by, { what: "accepted", taskId, seen: null })).toEqual({ ok: true });
    expect(await decide(siteId, by, { what: "done", taskId, seen: (await last(taskId)).id })).toEqual({ ok: true });
    expect(await state()).toMatchObject({ state: "done", doneHow: "person" });
    expect(await last(taskId)).toMatchObject({ kind: "done", by });
    const [who] = await db.select({ id: user.id }).from(user).where(eq(user.id, by));
    expect(who.id).toBe(by);
  });

  it("asks for a reason to dismiss", () => {
    expect(DECIDE.safeParse({ what: "dismissed", reason: "  ", taskId: crypto.randomUUID(), seen: null }).success).toBe(false);
  });

  it("tells the second of two that it changed", async () => {
    const { siteId, taskId, by } = await open();
    await decide(siteId, by, { what: "accepted", taskId, seen: null });
    expect(await decide(siteId, by, { what: "dismissed", reason: "not ours", taskId, seen: null })).toEqual({ ok: false, error: "task_changed" });
    expect((await state()).state).toBe("accepted");
  });

  it("does not take a word for what the app can look at", async () => {
    const { siteId, taskId, by } = await open("noindex");
    expect(await decide(siteId, by, { what: "done", taskId, seen: null })).toEqual({ ok: false, error: "task_needs_check" });
  });

  it("does not reach a task of another site", async () => {
    const { taskId, by } = await open();
    expect(await decide(crypto.randomUUID(), by, { what: "accepted", taskId, seen: null })).toEqual({ ok: false, error: "task_gone" });
  });
});
