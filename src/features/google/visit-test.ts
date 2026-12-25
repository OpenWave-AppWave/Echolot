import { and, desc, eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { connectionTest, site } from "@/platform/db/schema";
import { analyticsReport, GoogleError } from "@/platform/providers/google";
import { AI_SOURCES } from "./analytics";
import { dayIn } from "./days";
import { clean, connectedSource, tokenFor } from "./source";

// The one visit that proves a connection (a person asks ChatGPT about the site and opens the link from the answer).

/** Analytics shows a visit within 48 hours, or it does not show it. */
export const TEST_HOURS = 48;

export const lastTest = async (siteId: string) => (await db.select().from(connectionTest).where(eq(connectionTest.siteId, siteId)).orderBy(desc(connectionTest.startedAt)).limit(1))[0] ?? null;

// A test is found again by its time, so the code writes it: the database would keep microseconds a Date cannot hold.
export async function startVisitTest(siteId: string, by: string) {
  if (!(await connectedSource(siteId, "ga4"))) return false;
  if ((await lastTest(siteId))?.status !== "pending") await db.insert(connectionTest).values({ siteId, startedAt: new Date(), startedBy: by, status: "pending" });
  return true;
}

export async function skipVisitTest(siteId: string, by: string) {
  const last = await lastTest(siteId);
  if (last?.status === "pending") await db.update(connectionTest).set({ status: "skipped" }).where(and(eq(connectionTest.siteId, siteId), eq(connectionTest.startedAt, last.startedAt)));
  else await db.insert(connectionTest).values({ siteId, startedAt: new Date(), startedBy: by, status: "skipped" });
}

/** "202612251130": the minute in a property's zone, as Analytics writes it. */
const minuteIn = (at: Date, zone: string) => `${dayIn(at, zone)}${at.toLocaleTimeString("en-GB", { timeZone: zone, hourCycle: "h23", hour: "2-digit", minute: "2-digit" })}`.replace(/\D/g, "");

/** Looks for the visit of every test that waits, or of one site's. A look that does not succeed decides nothing. */
export async function checkVisits(siteId?: string, now = new Date()) {
  const waiting = await db.select().from(connectionTest).innerJoin(site, eq(site.id, connectionTest.siteId)).where(and(eq(connectionTest.status, "pending"), siteId ? eq(connectionTest.siteId, siteId) : undefined));
  for (const { connection_test: test } of waiting) {
    const source = await connectedSource(test.siteId, "ga4");
    if (!source) continue;
    const where = and(eq(connectionTest.siteId, test.siteId), eq(connectionTest.startedAt, test.startedAt), eq(connectionTest.status, "pending"));
    try {
      const zone = source.timeZone!;
      const since = minuteIn(test.startedAt, zone);
      const { rows } = await analyticsReport(await tokenFor(source), source.property, { startDate: dayIn(test.startedAt, zone), endDate: dayIn(now, zone), dimensions: ["dateHourMinute", "sessionSource", "landingPage"], metrics: ["sessions"], only: { field: "sessionSource", regexp: AI_SOURCES }, offset: 0 });
      const found = rows.filter(({ keys, values }) => keys[0] >= since && values[0] > 0).sort((a, b) => a.keys[0].localeCompare(b.keys[0]))[0];
      if (found) {
        const [minute, from, page] = found.keys.map(clean);
        await db.update(connectionTest).set({ status: "arrived", arrivedAt: now, day: `${minute.slice(0, 4)}-${minute.slice(4, 6)}-${minute.slice(6, 8)}`, source: from, page }).where(where);
      } else if (now.getTime() - test.startedAt.getTime() >= TEST_HOURS * 3_600_000) await db.update(connectionTest).set({ status: "missing" }).where(where);
    } catch (error) {
      console.error(`connection test not checked: ${error instanceof GoogleError ? error.code : "error"}`);
    }
  }
}
