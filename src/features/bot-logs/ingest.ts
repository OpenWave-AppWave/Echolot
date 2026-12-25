import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { eq } from "drizzle-orm";
import { adminChange, type Result, type SignedIn } from "@/platform/auth/access";
import { createInviteToken, hashInviteToken } from "@/platform/auth/tokens";
import { db } from "@/platform/db/client";
import { type LiveSource, logAlive, logSource, site } from "@/platform/db/schema";
import { MOST_LINES } from "./read-file";
import { storeLines } from "./store";

// Lines that a server or an app sends by itself, with a token of its site.

const MOST_UNPACKED = 50 * 1024 * 1024;
const MOST_IN_BATCH = 50_000;
const HOUR = 3_600_000;
const unpack = promisify(gunzip);

/** The token is given here and never again. The one before stops working, and nothing is known of the new one yet. */
export const makeToken = (siteId: string, kind: LiveSource, by: SignedIn): Promise<Result<{ token: string }>> =>
  adminChange<{ token: string }>(by, { password: null }, async ({ tx }) => {
    // Locked, so that the site cannot be removed before its token is stored.
    const [found] = await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    if (!found) return { ok: false, error: "site_gone" };
    const { token, tokenHash } = createInviteToken();
    const values = { kind, tokenHash, heartbeatAt: null, lineAt: null, writtenAt: null, backlogBytes: null };
    await tx.insert(logSource).values({ siteId, ...values }).onConflictDoUpdate({ target: logSource.siteId, set: values });
    return { ok: true, token };
  });

/** What was sent stays. */
export const revokeToken = (siteId: string, by: SignedIn): Promise<Result> =>
  adminChange(by, { password: null }, async ({ tx }) => {
    await tx.delete(logSource).where(eq(logSource.siteId, siteId));
    return { ok: true };
  });

export type Sender = { siteId: string; kind: LiveSource; tokenHash: string };
/** Whose token stands in the header. Null: nobody's, also when it was revoked or its site is gone. */
export async function sourceOf(authorization: string | null): Promise<Sender | null> {
  const token = /^Bearer ([\w-]{43})$/i.exec(authorization ?? "")?.[1];
  if (!token) return null;
  const [found] = await db.select({ siteId: logSource.siteId, kind: logSource.kind, tokenHash: logSource.tokenHash }).from(logSource).where(eq(logSource.tokenHash, hashInviteToken(token)));
  return found ?? null;
}

/** How the log is that the sender reads. */
export type LogState = { writtenAt: Date | null; backlogBytes: number };

/**
 * Takes one batch: lines, also as gzip, or nothing at all, which only says that the sender works. A batch may come again:
 * a line is stored once. "ended": the token stopped working meanwhile. "unreadable": no line could be read. `log`: only when the sender says it.
 */
export async function takeBatch({ siteId, kind, tokenHash }: Sender, body: Buffer, now = new Date(), log?: LogState): Promise<"taken" | "ended" | "too_large" | "unreadable" | "no_lists"> {
  let text = body;
  if (body[0] === 0x1f && body[1] === 0x8b)
    try {
      text = await unpack(body, { maxOutputLength: MOST_UNPACKED });
    } catch (error) {
      return (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "too_large" : "unreadable";
    }
  // The limit of the split stops a body of nothing but ends of lines. The last line has an end too.
  const parts = text.toString("utf8").split("\n", MOST_IN_BATCH + 2);
  const lines = parts.flatMap((one) => one.trim() || []);
  if (parts.length > MOST_IN_BATCH + 1 || lines.length > MOST_IN_BATCH) return "too_large";
  const holds = await db.transaction(async (tx) => {
    const found = await tx.update(logSource).set({ heartbeatAt: now, ...log }).where(eq(logSource.tokenHash, tokenHash)).returning({ siteId: logSource.siteId });
    if (found.length) await tx.insert(logAlive).values({ siteId, hour: new Date(Math.floor(now.getTime() / HOUR) * HOUR) }).onConflictDoNothing();
    return found.length > 0;
  });
  if (!holds) return "ended";
  let [bots, unreadable] = [0, 0];
  // In parts, so that the app answers others in between.
  for (let from = 0; from < lines.length; from += MOST_LINES) {
    const stored = await storeLines(siteId, { lines: lines.slice(from, from + MOST_LINES) }, kind, now);
    if (!stored) return "ended";
    if (stored === "no_lists") return stored;
    bots += stored.added + stored.known + stored.limited;
    unreadable += stored.unreadable ?? 0;
  }
  if (bots) await db.update(logSource).set({ lineAt: now }).where(eq(logSource.tokenHash, tokenHash));
  return lines.length && unreadable === lines.length ? "unreadable" : "taken";
}
