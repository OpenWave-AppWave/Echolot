import { and, asc, eq, inArray } from "drizzle-orm";
import { storable } from "@/lib/storable";
import { db } from "@/platform/db/client";
import { type ProbeKind, siteProbe } from "@/platform/db/schema";
import type { Answer } from "@/platform/providers/dataforseo";
import type { StepContext, StoreUnit } from "@/platform/runs/steps";

// How the readings of what surrounds a website are stored and found again.

export const MB = 1024 * 1024;
/** The first word of a unit's name, and the rest. */
export const split = (unit: string) => [unit.slice(0, unit.indexOf(" ")), unit.slice(unit.indexOf(" ") + 1)];
export const probes = (runId: string, ...kinds: ProbeKind[]) => db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), inArray(siteProbe.kind, kinds))).orderBy(asc(siteProbe.at));

export type About = { kind: ProbeKind; address: string; firmId?: string; pageId?: string };
/** `found`: the provider knows something. `empty`: it knows nothing, which is no zero. */
export const keep = ({ siteId, runId }: StepContext, about: About, got: Answer | null, facts: Record<string, unknown>): StoreUnit => async (tx) =>
  void (await tx.insert(siteProbe).values({ siteId, runId, ...about, facts: JSON.parse(JSON.stringify({ state: got?.state === "empty" ? "empty" : "found", ...facts }), storable), rawResponseId: got?.rawResponseId, callId: got?.callId, at: got?.readAt ?? new Date() }));
