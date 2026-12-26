import { and, eq, isNotNull } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/platform/db/client";
import { logSource, site, siteSource, type SourceKind } from "@/platform/db/schema";
import { CONNECTIONS } from "@/platform/shell/nav";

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
