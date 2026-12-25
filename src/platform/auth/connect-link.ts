import { and, desc, eq, inArray, isNotNull, isNull, lte, notExists, or, sql } from "drizzle-orm";
import { lockAccess, type Result, roleIfSignedIn, type SignedIn } from "@/platform/auth/access";
import { createInviteToken, hashInviteToken } from "@/platform/auth/tokens";
import { db, type Tx } from "@/platform/db/client";
import { bingSource, connectLink, GOOGLE_KINDS, googleGrant, googleSource, site, siteSource, user } from "@/platform/db/schema";

// The link that lets the owner of a website, who has no account here, connect its Google and Bing data once.

const LINK_MS = 7 * 86_400_000;
const isOpen = and(isNull(connectLink.usedAt), isNull(connectLink.revokedAt));
const revoke = (tx: Tx, siteId: string) => tx.update(connectLink).set({ revokedAt: new Date() }).where(and(eq(connectLink.siteId, siteId), isOpen)).returning({ id: connectLink.id });

/** The token is given here and never again. The site's earlier link ends, and so does a sign-in that waits for a choice: the choice is the owner's now. */
export async function createLink(by: SignedIn, siteId: string): Promise<Result<{ token: string; expiresAt: Date }>> {
  return db.transaction(async (tx) => {
    await lockAccess(tx, true);
    if (!(await roleIfSignedIn(tx, by))) return { ok: false, error: "unauthorized" };
    // Two at once wait for each other here, so that the later one ends the earlier.
    const [found] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    if (!found) return { ok: false, error: "site_gone" };
    await revoke(tx, siteId);
    const { token, tokenHash } = createInviteToken();
    const expiresAt = new Date(Date.now() + LINK_MS);
    // Our clock, not the database's: it is compared with when a source was confirmed.
    await tx.insert(connectLink).values({ siteId, tokenHash, createdBy: by.id, createdAt: new Date(), expiresAt });
    await tx.update(googleSource).set({ facts: {} }).where(and(eq(googleSource.siteId, siteId), isNull(googleSource.property)));
    await tx.delete(googleGrant).where(and(eq(googleGrant.siteId, siteId), notExists(tx.select().from(googleSource).where(eq(googleSource.grantId, googleGrant.id)))));
    return { ok: true, token, expiresAt };
  });
}

export const revokeLink = (siteId: string) =>
  db.transaction(async (tx) => {
    await revoke(tx, siteId);
    await endSignIns(tx, siteId);
  });

/** A sign-in that waited under a link ends with it: the token of somebody outside the team is not kept for a later choice. */
async function endSignIns(tx: Tx, siteId: string) {
  // Only of links that are over: a sign-in under a newer, open one is still waiting.
  const over = tx.select({ id: connectLink.id }).from(connectLink).where(and(eq(connectLink.siteId, siteId), or(isNotNull(connectLink.usedAt), isNotNull(connectLink.revokedAt), lte(connectLink.expiresAt, new Date()))));
  const theirs = tx.select({ id: sql<string>`${googleGrant.id}::text` }).from(googleGrant).where(and(eq(googleGrant.siteId, siteId), inArray(googleGrant.linkId, over)));
  await tx.update(googleSource).set({ facts: {} }).where(and(eq(googleSource.siteId, siteId), isNull(googleSource.property), inArray(sql`${googleSource.facts}->>'grant'`, theirs)));
  await tx.delete(googleGrant).where(and(eq(googleGrant.siteId, siteId), inArray(googleGrant.linkId, over), notExists(tx.select().from(googleSource).where(eq(googleSource.grantId, googleGrant.id)))));
}

/** For the hourly job: nobody presses anything when a link runs out, and one ended with its maker has no press either. */
export async function endExpiredSignIns(at: Date) {
  const due = await db.selectDistinct({ siteId: googleGrant.siteId }).from(googleGrant).innerJoin(connectLink, eq(connectLink.id, googleGrant.linkId)).where(or(lte(connectLink.expiresAt, at), isNotNull(connectLink.revokedAt)));
  for (const { siteId } of due) await db.transaction((tx) => endSignIns(tx, siteId)).catch((error: unknown) => console.error(`sign-in not ended: ${error instanceof Error ? error.name : "error"}`));
}

/** The newest link of a site, with who made it. */
export async function lastLink(siteId: string, now = new Date()) {
  const [found] = await db.select({ link: connectLink, by: user.name }).from(connectLink).innerJoin(user, eq(user.id, connectLink.createdBy)).where(eq(connectLink.siteId, siteId)).orderBy(desc(connectLink.createdAt)).limit(1);
  return found ? { by: found.by, expiresAt: found.link.expiresAt, usedAt: found.link.usedAt, state: stateOfLink(found.link, now) } : null;
}

/** Somebody connected this source with a link made at or after `since`. */
export const connectedByLink = ({ confirmedBy, confirmedAt }: { confirmedBy: string | null; confirmedAt: Date | null }, since: Date) => confirmedBy === null && !!confirmedAt && confirmedAt >= since;

const stateOfLink = ({ usedAt, revokedAt, expiresAt }: typeof connectLink.$inferSelect, now: Date) => (usedAt ? "used" : revokedAt ? "revoked" : expiresAt <= now ? "expired" : "open");

export type OpenLink = { state: "open"; id: string; siteId: string; createdAt: Date; expiresAt: Date };
/** What a token opens. Of a link that is not open only that is said, and nothing about the site. */
export async function findLink(token: unknown, now = new Date()): Promise<OpenLink | { state: "used" | "revoked" | "expired" | "unknown" }> {
  if (typeof token !== "string" || !/^[\w-]{43}$/.test(token)) return { state: "unknown" };
  const [found] = await db.select().from(connectLink).where(eq(connectLink.tokenHash, hashInviteToken(token)));
  if (!found) return { state: "unknown" };
  const state = stateOfLink(found, now);
  return state === "open" ? { state, id: found.id, siteId: found.siteId, createdAt: found.createdAt, expiresAt: found.expiresAt } : { state };
}

/** Asked in every transaction that writes for the link: Google is slow, and the link may have ended meanwhile. It stays locked, so it cannot end before the write does. */
export async function linkHolds(tx: Tx, linkId: string, siteId: string) {
  const [found] = await tx.select().from(connectLink).where(and(eq(connectLink.id, linkId), eq(connectLink.siteId, siteId))).for("update");
  return !!found && stateOfLink(found, new Date()) === "open";
}

/** A Bing key is an admin's to give: only a link that an admin made carries it to the owner. */
export async function carriesBing(linkId: string, tx: Tx | typeof db = db) {
  const [found] = await tx.select({ role: user.role }).from(connectLink).innerJoin(user, eq(user.id, connectLink.createdBy)).where(eq(connectLink.id, linkId));
  return found?.role === "admin";
}

/** Uses the link up once Google's two sources and Bing are connected, or when the person says that the one they connected is all (`enough`). */
export async function finishLink({ id, siteId }: Pick<OpenLink, "id" | "siteId">, enough = false): Promise<boolean> {
  return db.transaction(async (tx) => {
    if (!(await linkHolds(tx, id, siteId))) return false;
    const [link] = await tx.select({ createdAt: connectLink.createdAt }).from(connectLink).where(eq(connectLink.id, id));
    const connected = await tx.select({ confirmedBy: googleSource.confirmedBy, confirmedAt: googleSource.confirmedAt }).from(googleSource).innerJoin(siteSource, and(eq(siteSource.siteId, googleSource.siteId), eq(siteSource.kind, googleSource.kind))).where(and(eq(googleSource.siteId, siteId), inArray(googleSource.kind, [...GOOGLE_KINDS]), eq(siteSource.state, "connected"), isNotNull(googleSource.property)));
    connected.push(...(await tx.select({ confirmedBy: bingSource.confirmedBy, confirmedAt: bingSource.confirmedAt }).from(bingSource).innerJoin(siteSource, and(eq(siteSource.siteId, bingSource.siteId), eq(siteSource.kind, "bing"))).where(and(eq(bingSource.siteId, siteId), eq(siteSource.state, "connected"), isNotNull(bingSource.confirmedAt)))));
    const theirs = connected.some((source) => connectedByLink(source, link.createdAt));
    if (enough ? !theirs : connected.length < GOOGLE_KINDS.length + ((await carriesBing(id, tx)) ? 1 : 0)) return false;
    await tx.update(connectLink).set({ usedAt: new Date() }).where(eq(connectLink.id, id));
    await endSignIns(tx, siteId);
    return true;
  });
}
