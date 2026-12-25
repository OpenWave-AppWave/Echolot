import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/platform/db/client";
import { enquiryCount, site } from "@/platform/db/schema";
import { addMonths, dayIn } from "@/lib/days";
import { enquiriesIn } from "./traffic";

// Two figures of one month, side by side and never added: one person can be in both.

/** The months a number can be typed in for: the 12 that have ended, the last one first. */
export async function monthsToType(siteId: string, now = new Date()) {
  const [found] = await db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId));
  if (!found) return [];
  const today = dayIn(now, found.timeZone);
  return Array.from({ length: 12 }, (_, i) => addMonths(today, -1 - i));
}

const COUNT = z.number().int().min(0).max(1_000_000);

/** Null takes the number of a month away again: nothing typed is not zero. */
export async function saveEnquiries(siteId: string, month: string, count: number | null, by: string): Promise<boolean> {
  if (!(await monthsToType(siteId)).includes(month) || (count !== null && !COUNT.safeParse(count).success)) return false;
  if (count === null) await db.delete(enquiryCount).where(and(eq(enquiryCount.siteId, siteId), eq(enquiryCount.month, month)));
  else await db.insert(enquiryCount).values({ siteId, month, count, by }).onConflictDoUpdate({ target: [enquiryCount.siteId, enquiryCount.month], set: { count, by, at: new Date() } });
  return true;
}

/** Each month somebody typed a number for, the last first, and what Analytics counted in it. */
export async function enquiryMonths(siteId: string) {
  const typed = await db.select({ month: enquiryCount.month, named: enquiryCount.count }).from(enquiryCount).where(eq(enquiryCount.siteId, siteId)).orderBy(desc(enquiryCount.month)).limit(12);
  return Promise.all(typed.map(async (one) => ({ ...one, counted: await enquiriesIn(siteId, one.month) })));
}
