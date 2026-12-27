import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { followedPhrase, page, phrase, positionReading, run, runPlan, site, siteChange } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { planPositions, readingDay } from "./plan";

beforeEach(async () => {
  for (const table of [site, runPlan]) await db.delete(table);
});
afterAll(async () => db.$client.end());

/** A firm in Warsaw time that follows one phrase. */
async function following() {
  const addedBy = await newMember();
  const firm = await newSite("kowalski.example", { confirmedAt: new Date(), confirmedBy: addedBy, businessType: "national_service", city: "Kraków", locationCode: 1011367, timeZone: "Europe/Warsaw" });
  const [{ id: phraseId }] = await db.insert(phrase).values({ siteId: firm.id, text: "przegląd", country: "PL", language: "pl", origin: "idea" }).returning();
  await db.insert(followedPhrase).values({ phraseId, siteId: firm.id, purpose: "offer", city: "Kraków", locationCode: 1011367, core: true, onMaps: false, addedBy });
  return firm;
}

describe("[U.8] [G.2] [G.3] the days on which positions are read", () => {
  // December 1, 2026 is a Tuesday.
  const day = (n: number) => addDays("2026-12-01", n - 1);
  it("are all of them until something was read and for seven days from then, and Monday and Thursday after", () => {
    expect(readingDay(day(1), null, [])).toBe(day(1));
    expect(readingDay(day(8), day(2), [])).toBe(day(8));
    expect(readingDay(day(9), day(2), [])).toBe(day(10));
    // Tuesday to Thursday, Friday to Monday, and the two days themselves.
    expect([15, 17, 18, 21].map((n) => readingDay(day(n), day(1), []))).toEqual([day(17), day(17), day(21), day(21)]);
  });
  it("are the seven after a change too, whatever was found later", () => {
    // Changed on Tuesday the 15th: not that day, the 16th to the 22nd, then Thursday.
    expect([15, 16, 22, 23].map((n) => readingDay(day(n), day(1), [day(15)]))).toEqual([day(16), day(16), day(22), day(24)]);
    expect(readingDay(day(22), day(1), [day(15), day(22)])).toBe(day(22));
  });
});

describe("[U.8] [G.2] the next reading is planned", () => {
  const planned = async (siteId: string) => (await db.select().from(runPlan).where(eq(runPlan.siteId, siteId)))[0]?.startsAt;
  it("at six where the site is, at once when that has passed, and once a day", async () => {
    const firm = await following();
    const today = dayIn(new Date(), firm.timeZone);
    const at = (day: string, time: string) => localInstant(day, time, firm.timeZone);
    const plan = async (now: Date) => {
      await db.delete(runPlan);
      await planPositions(now);
      return planned(firm.id);
    };
    expect(await plan(at(today, "03:00"))).toEqual(at(today, "06:00"));
    expect(await plan(at(today, "09:30"))).toEqual(at(today, "09:30"));
    // What is planned already stays.
    await planPositions(at(today, "10:30"));
    expect(await planned(firm.id)).toEqual(at(today, "09:30"));
    await db.insert(run).values({ siteId: firm.id, kind: "positions", createdAt: at(today, "09:30") });
    expect(await plan(at(today, "10:30"))).toEqual(at(addDays(today, 1), "06:00"));
    await db.update(followedPhrase).set({ endedAt: new Date() });
    expect(await plan(at(today, "10:30"))).toBeUndefined();
  });

  it("a change on the website brings a planned reading forward, and a reading that failed does not start the first seven days", async () => {
    const firm = await following();
    const [{ id: followedId }] = await db.select({ id: followedPhrase.id }).from(followedPhrase);
    const at = (day: string, time: string) => localInstant(day, time, firm.timeZone);
    const planAt = async (now: Date) => {
      await planPositions(now);
      return planned(firm.id);
    };
    const read = { followedId, siteId: firm.id, surface: "google" as const };
    await db.insert(positionReading).values({ ...read, day: "2026-10-01", problem: "partial" });
    // Tuesday: nothing was read yet.
    expect(await planAt(at("2026-10-20", "03:00"))).toEqual(at("2026-10-20", "06:00"));
    await db.delete(runPlan);
    await db.insert(positionReading).values({ ...read, day: "2026-10-02", rank: 3, url: "https://kowalski.example/", depth: 20 });
    expect(await planAt(at("2026-10-20", "03:00"))).toEqual(at("2026-10-22", "06:00"));
    // [Q.5] A new date alone changes nothing that is found.
    const [{ id: pageId }] = await db.insert(page).values({ siteId: firm.id, address: "/oferta", studied: true }).returning();
    await db.insert(siteChange).values({ siteId: firm.id, pageId, at: at("2026-10-20", "23:20"), field: "date", before: "a", after: "b", planned: false });
    // [U.8] Nor does a blog that adds an address to the sitemap every day have its phrases read daily.
    await db.insert(siteChange).values({ siteId: firm.id, at: at("2026-10-20", "23:20"), field: "sitemap", before: null, after: "/blog/nowy", planned: false });
    expect(await planAt(at("2026-10-20", "23:25"))).toEqual(at("2026-10-22", "06:00"));
    await db.insert(siteChange).values({ siteId: firm.id, pageId, at: at("2026-10-20", "23:30"), field: "title", before: "a", after: "b", planned: false });
    expect(await planAt(at("2026-10-20", "23:45"))).toEqual(at("2026-10-21", "06:00"));
    // The clocks go back on Sunday the 25th: six there is an hour later in UTC than the day before.
    await db.delete(runPlan);
    expect(await planAt(at("2026-10-24", "03:00"))).toEqual(new Date("2026-10-24T04:00:00Z"));
    await db.delete(runPlan);
    expect(await planAt(at("2026-10-25", "00:30"))).toEqual(new Date("2026-10-25T05:00:00Z"));
  });
});
