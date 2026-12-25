import { eq } from "drizzle-orm";
import { gateOfRun, judgedRun } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { site, type RunStatus } from "@/platform/db/schema";
import type { Register } from "./brief/data";
import { disputesOf } from "./disputes";
import { doneListOf } from "./done-list";

/** The list of one site: what point zero saw, and the register as it is today. `register`: null when nobody read the facts. */
export async function doneOf(siteId: string, zero: { id: string; at: Date; status: RunStatus }, register: Register | null, today = new Date()) {
  const [about] = await db.select({ businessType: site.businessType }).from(site).where(eq(site.id, siteId));
  const [{ judged, content }, probe] = await Promise.all([judgedRun(siteId, zero.id, about?.businessType ?? null), gateOfRun(siteId, zero.id)]);
  // Each fact once, however many pages repeat it, and the disagreements that the brief lists.
  const confirmed = register?.facts.filter((one) => one.confirmedAt).length ?? 0;
  const open = register && disputesOf(register);
  const stateOf = (stage: typeof judged.index | typeof judged.candidate, code: string) => stage?.checks.find((one) => one.code === code)?.state ?? "unknown";
  const [inGoogle, title, bing] = (["google_missing", "google_title_old", "bing_current"] as const).map((code) => stateOf(judged.index, code));
  const listing = stateOf(judged.candidate, "listing_missing");
  const measured = (content?.pages ?? []).flatMap(({ lighthouse }) => lighthouse?.accessibility ?? []);
  return doneListOf({
    zero,
    today,
    register: register && open && { confirmed, unconfirmed: register.facts.length - confirmed, disagreements: open.disputes.length + open.gone.length },
    probe,
    titles: inGoogle === "wrong" ? "missing" : title === "wrong" ? "wrong" : inGoogle === "good" && title === "good" ? "good" : "unknown",
    bing: bing as "good" | "wrong" | "access" | "unknown",
    listing: ({ good: "read", wrong: "missing", note: "map", maybe: "uncertain" } as const)[listing as "good" | "wrong" | "note" | "maybe"] ?? "unread",
    accessibility: measured.length ? Math.min(...measured) : null,
  });
}
