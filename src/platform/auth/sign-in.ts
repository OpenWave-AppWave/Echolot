import { verifyPassword } from "better-auth/crypto";
import { eq, sql } from "drizzle-orm";
import type { Locale } from "@/lib/locale";
import { db } from "@/platform/db/client";
import { session, user } from "@/platform/db/schema";
import { currentPasswordHash, temporaryIsFresh } from "./access";

/** Signing in again in the same browser ends the session it had: its cookie is gone, so nobody could sign it out any more. */
export async function endReplacedSession(oldToken: string, newToken: string) {
  if (oldToken !== newToken) await db.delete(session).where(eq(session.token, oldToken));
}

/**
 * Whether a sign-in may keep the session it just made. The library checks the password first and stores the session
 * later; a reset, a password change or a removal in between ended every session but this one. Asked again here with
 * the member locked, as each of them locks it: either it is seen here, or it sees this session and ends it.
 * The request's language becomes the member's only while they have not picked one.
 */
export async function confirmSignIn(made: { id: string; userId: string }, password: unknown, locale: Locale): Promise<boolean> {
  const hash = await currentPasswordHash(made.userId);
  const right = hash !== null && typeof password === "string" && (await verifyPassword({ hash, password }));
  return db.transaction(async (tx) => {
    const [member] = await tx.select({ deactivatedAt: user.deactivatedAt, temporary: user.mustChangePassword }).from(user).where(eq(user.id, made.userId)).for("no key update");
    if (right && member && !member.deactivatedAt && (await currentPasswordHash(made.userId, tx)) === hash && (!member.temporary || (await temporaryIsFresh(tx, made.userId)))) {
      await tx.update(user).set({ lastSignInAt: new Date(), locale: sql`coalesce(${user.locale}, ${locale})` }).where(eq(user.id, made.userId));
      return true;
    }
    await tx.delete(session).where(eq(session.id, made.id));
    return false;
  });
}
