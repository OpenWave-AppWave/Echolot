import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { run, type RunKind, runPlan, site, siteChange, task } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { cycleDay, planCycles } from "./plan";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const zone = "Europe/Warsaw";
const at = (day: string, time = "06:00") => localInstant(day, time, zone);
const ran = (siteId: string, kind: RunKind, createdAt: Date, status: "done" | "partial" | "failed" | "running" = "done") => db.insert(run).values({ siteId, kind, status, createdAt });
/** A site whose point zero was measured on September 1, 2026, and whose rhythm was switched on two days later. */
async function measured(values: Partial<typeof site.$inferInsert> = {}) {
  const { id } = await newSite("example.com", { timeZone: zone, measureSince: at("2026-09-03", "15:00"), ...values });
  await ran(id, "point_zero", at("2026-09-01", "11:00"));
  return id;
}
const planned = async (siteId: string, kind: RunKind = "cycle") => (await db.select().from(runPlan).where(and(eq(runPlan.siteId, siteId), eq(runPlan.kind, kind))))[0]?.startsAt;
const plan = async (siteId: string, now: Date) => {
  await planCycles(now);
  return planned(siteId);
};
const change = (siteId: string, when: Date, isPlanned = true) => db.insert(siteChange).values({ siteId, at: when, field: "price", before: "199 zł", after: "249 zł", planned: isPlanned });

it("[U.8] a measurement is due 30 days after the last one, or 14 after a change that was meant, and never on the day of switching on", () => {
  expect(cycleDay("2026-09-01", "2026-09-03", null)).toBe("2026-10-01");
  expect(cycleDay("2026-09-01", "2026-09-03", "2026-09-10")).toBe("2026-09-24");
  expect(cycleDay("2026-09-01", "2026-09-03", "2026-09-25")).toBe("2026-10-01");
  expect(cycleDay("2026-09-01", "2026-11-20", null)).toBe("2026-11-21");
});

describe("[F9.r] the next measurement", () => {
  it("is never planned while the rhythm is off, before point zero has ended or while paid readings are stopped", async () => {
    const off = await measured({ measureSince: null });
    for (const day of ["2026-09-02", "2026-10-02", "2027-09-02"]) expect(await plan(off, at(day))).toBeUndefined();
    const { id: early } = await newSite("example.pl", { timeZone: zone, measureSince: at("2026-09-03") });
    await ran(early, "trial", at("2026-09-01"));
    await ran(early, "point_zero", at("2026-09-02"), "failed");
    await ran(early, "point_zero", at("2026-09-03"), "running");
    expect(await plan(early, at("2026-10-20"))).toBeUndefined();
    expect(await planned(early, "drift")).toBeUndefined();
  });

  it("follows the switch, a stop of paid readings and a mark taken back", async () => {
    const id = await measured();
    const now = at("2026-09-12", "10:00");
    expect(await plan(id, now)).toEqual(at("2026-10-01"));
    await change(id, at("2026-09-11"), false);
    expect(await plan(id, now)).toEqual(at("2026-10-01"));
    await db.update(siteChange).set({ planned: true });
    expect(await plan(id, now)).toEqual(at("2026-09-25"));
    await db.update(siteChange).set({ planned: false });
    expect(await plan(id, now)).toEqual(at("2026-10-01"));
    await db.update(site).set({ autoPausedAt: now });
    expect(await plan(id, now)).toBeUndefined();
    await db.update(site).set({ autoPausedAt: null });
    expect(await plan(id, now)).toEqual(at("2026-10-01"));
    await db.update(site).set({ measureSince: null });
    expect(await plan(id, now)).toBeUndefined();
  });

  it("waits 14 days after a task that was done, and not after one done before the last measurement", async () => {
    const id = await measured();
    const [{ id: taskId }] = await db.insert(task).values({ siteId: id, matter: "title", place: "/", stage: 3, strength: "strong", impact: 3, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons: [], state: "done", doneHow: "person", doneAt: at("2026-08-30") }).returning();
    expect(await plan(id, at("2026-09-06"))).toEqual(at("2026-10-01"));
    await db.update(task).set({ doneAt: at("2026-09-05", "12:00") }).where(eq(task.id, taskId));
    expect(await plan(id, at("2026-09-06"))).toEqual(at("2026-09-19"));
  });

  it("comes at day 30 for a website that its owner changes every day", async () => {
    const id = await measured();
    for (let day = "2026-09-05"; day < "2026-10-01"; day = addDays(day, 1)) {
      await change(id, at(day, "12:00"));
      const next = await plan(id, at(day, "13:00"));
      expect(next).toEqual(at(day < "2026-09-17" ? addDays(day, 14) : "2026-10-01"));
      // The first change alone would have been measured after 14 days: every later one moves it, and the 30 days end it.
      expect(next! <= at("2026-10-01")).toBe(true);
    }
  });

  it("keeps a time that has come until the worker starts it, so a worker off for a day makes one, and plans no second", async () => {
    const id = await measured();
    await plan(id, at("2026-09-30"));
    for (const now of [at("2026-10-01"), at("2026-10-01", "06:05"), at("2026-10-02", "09:00")]) expect(await plan(id, now)).toEqual(at("2026-10-01"));
    // One that somebody started by hand meanwhile stands for it, also when it fails.
    await ran(id, "cycle", at("2026-10-02", "09:00"), "failed");
    expect(await plan(id, at("2026-10-02", "09:05"))).toEqual(at("2026-11-01"));
  });

  it("never lies in the past: what was due long ago comes the next morning", async () => {
    const id = await measured();
    expect(await plan(id, at("2026-12-10", "05:00"))).toEqual(at("2026-12-10"));
    await db.delete(runPlan);
    expect(await plan(id, at("2026-12-10", "15:00"))).toEqual(at("2026-12-11"));
  });

  it("two cycles with a planned change between them stand at six on both sides of a change of the clocks", async () => {
    const id = await measured();
    // Six in the morning is four in UTC in summer, and five after October 25.
    expect(await plan(id, at("2026-09-20"))).toEqual(new Date("2026-10-01T04:00:00Z"));
    await db.delete(runPlan);
    await ran(id, "cycle", at("2026-10-01"));
    expect(await plan(id, at("2026-10-02"))).toEqual(new Date("2026-10-31T05:00:00Z"));
    await change(id, at("2026-10-14", "20:00"));
    expect(await plan(id, at("2026-10-15"))).toEqual(new Date("2026-10-28T05:00:00Z"));
    await db.delete(runPlan);
    await ran(id, "cycle", at("2026-10-28"));
    expect(await plan(id, at("2026-10-29"))).toEqual(new Date("2026-11-27T05:00:00Z"));
  });
});

it("[F9.r] the website is looked at once a day at six without any switch, and once after a day without a worker", async () => {
  const id = await measured({ measureSince: null });
  const look = async (now: Date) => {
    await planCycles(now);
    return planned(id, "drift");
  };
  expect(await look(at("2026-10-24", "03:00"))).toEqual(at("2026-10-24"));
  await db.delete(runPlan);
  await ran(id, "drift", at("2026-10-24"));
  // The clocks go back that night.
  expect(await look(at("2026-10-24", "06:05"))).toEqual(new Date("2026-10-25T05:00:00Z"));
  // Nobody started it on the 25th.
  expect(await look(at("2026-10-26", "09:00"))).toEqual(new Date("2026-10-25T05:00:00Z"));
  await db.delete(runPlan);
  await ran(id, "drift", at("2026-10-26", "09:00"));
  expect(await look(at("2026-10-26", "09:05"))).toEqual(at("2026-10-27"));
});
