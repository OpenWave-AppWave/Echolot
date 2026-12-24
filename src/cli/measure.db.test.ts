import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { questionSet, run, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { measure } from "./measure";

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  await boss.createQueue("run-trial");
});
afterAll(async () => {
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
