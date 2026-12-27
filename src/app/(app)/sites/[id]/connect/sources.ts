import { eq } from "drizzle-orm";
import { bingOf } from "@/features/bing/server";
import { logsState } from "@/features/bot-logs/server";
import { db, withoutQueryValues } from "@/platform/db/client";
import { googleSource, siteSource } from "@/platform/db/schema";
import { CONNECTIONS } from "@/platform/shell/nav";

export type Source = { kind: (typeof CONNECTIONS)[number]; state: "on" | "off" | "broken"; /** What is known of one that is not connected. */ said?: "skipped" | "waiting" | "given" };

/** How each source of a website stands. Its page and the parts of the traffic page follow the same words. */
export async function sourcesOf(siteId: string): Promise<Source[]> {
  const [rows, google, bing, logs] = await withoutQueryValues(Promise.all([
    db.select({ kind: siteSource.kind, state: siteSource.state }).from(siteSource).where(eq(siteSource.siteId, siteId)),
    db.select({ kind: googleSource.kind, facts: googleSource.facts }).from(googleSource).where(eq(googleSource.siteId, siteId)),
    bingOf(siteId),
    logsState(siteId),
  ]));
  /** Connected to a property of another address: its numbers may be of another website. */
  const isOther = (kind: Source["kind"]) => (kind === "bing" ? !bing.matches : google.some((one) => one.kind === kind && one.facts.matches === false));
  return CONNECTIONS.map((kind) => {
    if (kind === "logs") return { kind, state: logs.state, ...(logs.state === "off" && (logs.isWaiting ? { said: "waiting" } : logs.hasDays ? { said: "given" } : {})) };
    const state = rows.find((row) => row.kind === kind)?.state;
    return { kind, state: state === "connected" ? (isOther(kind) ? "broken" : "on") : state === "needs_attention" ? "broken" : "off", ...(state === "skipped" && { said: "skipped" }) };
  });
}
