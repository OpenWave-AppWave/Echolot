import { and, eq, isNull, isNotNull } from "drizzle-orm";
import { gateOfRun, judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { fact, site, type RunStatus } from "@/platform/db/schema";
import { doneListOf } from "./done-list";

/** The list of one site: what point zero saw, and the register as it is today. `disagreements`: null when nobody read the facts. */
export async function doneOf(siteId: string, zero: { id: string; at: Date; status: RunStatus }, disagreements: number | null, today = new Date()) {
  const [about] = await db.select({ businessType: site.businessType }).from(site).where(eq(site.id, siteId));
  const current = and(eq(fact.siteId, siteId), isNull(fact.until));
  const [{ judged, content }, probe, confirmed, all] = await Promise.all([
    judgedRun(siteId, zero.id, about?.businessType ?? null),
    gateOfRun(siteId, zero.id),
    db.$count(fact, and(current, isNotNull(fact.confirmedAt))),
    db.$count(fact, current),
  ]);
  const stateOf = (stage: typeof judged.index | typeof judged.candidate, code: string) => stage?.checks.find((one) => one.code === code)?.state ?? "unknown";
  const titles = (["google_missing", "google_title_old"] as const).map((code) => stateOf(judged.index, code));
  const measured = (content?.pages ?? []).flatMap(({ lighthouse }) => lighthouse?.accessibility ?? []);
  return doneListOf({
    zero,
    today,
    register: disagreements === null ? null : { confirmed, unconfirmed: all - confirmed, disagreements },
    probe,
    titles: titles.includes("wrong") ? "wrong" : titles.every((one) => one === "good") ? "good" : "unknown",
    isListingRead: stateOf(judged.candidate, "listing_missing") !== "unknown",
    accessibility: measured.length ? Math.min(...measured) : null,
  });
}
