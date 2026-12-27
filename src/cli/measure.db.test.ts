import { and, eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { questionSet, run, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { measure } from "./measure";

let boss: PgBoss;
beforeAll(async () => {
  // The command stops its queue when it is done; here it runs more than once in one process.
  vi.spyOn(PgBoss.prototype, "stop").mockResolvedValue();
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue("run-trial");
  await boss.createQueue("run-cycle");
});
afterAll(async () => {
  vi.restoreAllMocks();
  await boss.stop({ graceful: false });
  await db.$client.end();
});

it("starts a trial with the newest approved questions, refuses it without them, and never starts point zero", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  const refuse = vi.fn(() => 64);
  const memberId = await newMember();
  const { id: siteId } = await newSite("measure.example");
  expect(await measure({ site: "measure.example", kind: "point_zero" }, refuse)).toBe(64);
  expect(refuse).toHaveBeenCalledWith("invalid kind");

  const approve = (id: string) => db.update(questionSet).set({ approvedAt: new Date(), approvedBy: memberId }).where(eq(questionSet.id, id));
  const newSet = async (version: number) => (await db.insert(questionSet).values({ siteId, version }).returning())[0].id;
  const first = await newSet(1);
  expect(await measure({ site: "measure.example", kind: "trial" }, refuse)).toBe(2);
  expect(said).toHaveBeenCalledWith("no approved questions: approve them on the page of the site first");
  await approve(first);
  const second = await newSet(2);
  await approve(second);
  await newSet(3);
  expect(await measure({ site: "measure.example", kind: "trial" }, refuse)).toBe(0);
  expect(await db.select({ kind: run.kind, questionSetId: run.questionSetId }).from(run).where(eq(run.siteId, siteId))).toEqual([{ kind: "trial", questionSetId: second }]);
  await db.delete(site).where(eq(site.id, siteId));
});

it("starts a cycle with the newest approved questions, only once point zero has ended, and tries nothing out after it", async () => {
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  const memberId = await newMember();
  const { id: siteId } = await newSite("cycle.example");
  const newSet = async (version: number) => (await db.insert(questionSet).values({ siteId, version, approvedAt: new Date(), approvedBy: memberId }).returning())[0].id;
  const asked = await newSet(1);
  const cycle = () => measure({ site: "cycle.example", kind: "cycle" }, () => 64);
  const refusal = "no point zero of this site has ended: measure it in the app first";
  expect(await cycle()).toBe(2);
  const [{ id: zero }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "running", questionSetId: asked }).returning();
  expect(await cycle()).toBe(2);
  expect(said.mock.calls.filter(([line]) => line === refusal)).toHaveLength(2);
  await db.update(run).set({ status: "partial" }).where(eq(run.id, zero));
  const changed = await newSet(2);
  expect(await cycle()).toBe(0);
  expect(await db.select({ questionSetId: run.questionSetId }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "cycle")))).toEqual([{ questionSetId: changed }]);
  expect(await cycle()).toBe(2);
  expect(said).toHaveBeenCalledWith("a run of this kind is already under way for this site");
  expect(await measure({ site: "cycle.example", kind: "trial" }, () => 64)).toBe(2);
  expect(said).toHaveBeenCalledWith("point zero of this site is measured or under way: nothing is tried out after it");
  await db.delete(site).where(eq(site.id, siteId));
});
