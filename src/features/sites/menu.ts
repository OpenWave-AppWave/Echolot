import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { cache } from "react";
import { db, withoutQueryValues } from "@/platform/db/client";
import { servesPlace } from "@/platform/db/listing";
import { GOOGLE_KINDS, logSource, MEASUREMENTS, run, type RunStatus, site, type SOURCE_STATES, siteSource, type SourceKind } from "@/platform/db/schema";
import { CONNECTIONS, type DataStep, type Menu, type SiteState } from "@/platform/shell/nav";
import { sitePage } from "./ui/site-parts";

/** Every site by its address, for the menus; read once per request. */
export const siteNames = cache(async () => (await db.select({ id: site.id, host: site.host, basePath: site.basePath }).from(site).orderBy(site.host, site.basePath)).map(({ id, host, basePath }) => ({ id, name: host + basePath })));

/** The logs have no state "connected": files say what was. They are connected once their sender has called. */
export const leftToConnect = (connected: SourceKind[], hasSender: boolean) => CONNECTIONS.filter((kind) => (kind === "logs" ? !hasSender : !connected.includes(kind))).length;

/** How many of the sources a person connects are not connected. */
export async function connectionsLeft(siteId: string) {
  const [connected, senders] = await Promise.all([
    db.select({ kind: siteSource.kind }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.state, "connected"))),
    db.$count(logSource, and(eq(logSource.siteId, siteId), isNotNull(logSource.heartbeatAt))),
  ]);
  return leftToConnect(connected.map(({ kind }) => kind), senders > 0);
}

/** Setting up ends when point zero starts; one that waits for a person or failed has what to show. */
export const stageOf = (pointZero: RunStatus | undefined): SiteState["stage"] => (!pointZero ? "setup" : pointZero === "queued" || pointZero === "running" ? "audit" : "ready");

/** Search Console and Analytics together. A source without a row was never connected. */
export function dataStep(states: (typeof SOURCE_STATES)[number][]): DataStep {
  if (states.includes("needs_attention")) return "attention";
  if (states.length < GOOGLE_KINDS.length || states.includes("not_connected")) return null;
  return states.includes("skipped") ? "skipped" : "done";
}

/** What the menu of a site follows, and what is said of setting it up. When it cannot be read nothing is said, and the menu shows every page. */
export async function siteMenu(id: string): Promise<{ state?: SiteState; setup?: Menu["setup"] }> {
  const { site: found } = await sitePage(id);
  try {
    const [google, measurements] = await withoutQueryValues(Promise.all([
      db.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, id), inArray(siteSource.kind, [...GOOGLE_KINDS]))),
      db.$count(run, and(eq(run.siteId, id), inArray(run.kind, [...MEASUREMENTS]))),
    ]));
    const [stage, isConfirmed] = [stageOf(found.pointZero?.status), found.confirmedAt !== null];
    return {
      state: { stage, isConfirmed, isMeasured: measurements > 0, servesPlace: servesPlace(found) },
      setup: stage === "setup" ? { id, isConfirmed, data: dataStep(google.map(({ state }) => state)), hasQuestions: found.questionsApproved } : stage === "audit" ? stage : undefined,
    };
  } catch (error) {
    console.error(`menu of a site not read (${error instanceof Error ? error.name : "unknown"})`);
    return {};
  }
}
