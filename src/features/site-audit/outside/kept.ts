import { and, asc, eq, inArray } from "drizzle-orm";
import { storable } from "@/lib/storable";
import { db } from "@/platform/db/client";
import { type ProbeKind, siteProbe } from "@/platform/db/schema";
import { type Answer, storedAnswer } from "@/platform/providers/dataforseo";
import { type StepContext, StepError, type StoreUnit } from "@/platform/runs/steps";
import { readAds } from "./reads";

// How the readings of what surrounds a website are stored and found again.

export const MB = 1024 * 1024;
/** The first word of a unit's name, and the rest. */
export const split = (unit: string) => [unit.slice(0, unit.indexOf(" ")), unit.slice(unit.indexOf(" ") + 1)];
export const probes = (runId: string, ...kinds: ProbeKind[]) => db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), inArray(siteProbe.kind, kinds))).orderBy(asc(siteProbe.at));

export type About = { kind: ProbeKind; address: string; firmId?: string; pageId?: string };
/** `found`: the provider knows something. `empty`: it knows nothing, which is no zero. */
export const keep = ({ siteId, runId }: StepContext, about: About, got: Answer | null, facts: Record<string, unknown>): StoreUnit => async (tx) =>
  void (await tx.insert(siteProbe).values({ siteId, runId, ...about, facts: JSON.parse(JSON.stringify({ state: got?.state === "empty" ? "empty" : "found", ...facts }), storable), rawResponseId: got?.rawResponseId, callId: got?.callId, at: got?.readAt ?? new Date() }));

/** The advertisements of a stored reading. One from before the last 30 days were counted is read again from its answer. Null: nobody can tell any more. */
export async function adsIn({ facts, callId }: Pick<typeof siteProbe.$inferSelect, "facts" | "callId">): Promise<ReturnType<typeof readAds> | null> {
  if ("recent" in facts) return facts as ReturnType<typeof readAds>;
  if (!callId) return null;
  try {
    return readAds((await storedAnswer(callId)) as Answer<"ads">);
  } catch (error) {
    if (error instanceof StepError) return null;
    throw error;
  }
}
