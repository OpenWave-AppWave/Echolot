import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import { type AdminStep, currentPasswordHash, lockAccess, normalizeEmail, provePassword, type Result, type SignedIn, temporaryIsFresh } from "@/platform/auth/access";
import { createInviteToken, createTemporaryPassword, hashInviteToken } from "@/platform/auth/tokens";
import { db, type Tx } from "@/platform/db/client";
import { accountEvent, passwordReset, session, user } from "@/platform/db/schema";
import { endOffersOf, endSessionsOf, setCredentialPassword } from "./offers";

const RESET_TTL_MS = 60 * 60 * 1000;

/**
 * Creates a one-hour reset link for an active member, replacing their previous one. Returns null for an unknown or
 * deactivated address; the caller answers the same either way.
 */
export async function requestPasswordReset(address: string, ip: string): Promise<{ token: string; email: string } | null> {
  const email = normalizeEmail(address);
  return db.transaction(async (tx) => {
    await lockAccess(tx, true);
    // Locked so two requests at once still leave one open link.
    const [member] = await tx.select({ id: user.id, deactivatedAt: user.deactivatedAt }).from(user).where(eq(user.email, email)).for("update");
    if (!member || member.deactivatedAt) return null;
    const now = new Date();
    await tx.delete(passwordReset).where(or(eq(passwordReset.userId, member.id), sql`${passwordReset.expiresAt} < ${now}`));
    const { token, tokenHash } = createInviteToken();
    await tx.insert(passwordReset).values({ userId: member.id, tokenHash, expiresAt: new Date(now.getTime() + RESET_TTL_MS) });
    // The visitor's address makes a reset requested by someone else traceable.
    await tx.insert(accountEvent).values({ type: "password_reset_requested", targetUserId: member.id, email, detail: ip });
    return { token, email };
  });
}

/** The address behind an open, unexpired reset link of an active member, or null. */
export async function findOpenReset(token: string) {
  const [found] = await db
    .select({ email: user.email })
    .from(passwordReset)
    .innerJoin(user, eq(user.id, passwordReset.userId))
    .where(and(eq(passwordReset.tokenHash, hashInviteToken(token)), gt(passwordReset.expiresAt, new Date()), isNull(user.deactivatedAt)));
  return found ?? null;
}

/** Uses the link up and sets the password; every session of the member ends (a stolen one included) and what they offered. */
export async function resetPassword(token: string, password: string, ip: string): Promise<Result<{ email: string }>> {
  const hash = await hashPassword(password);
  const open = and(eq(passwordReset.tokenHash, hashInviteToken(token)), gt(passwordReset.expiresAt, new Date()));
  return db.transaction(async (tx) => {
    // The member first, like everything else that ends their links; the delete then decides who used this one.
    const [asked] = await tx.select({ userId: passwordReset.userId }).from(passwordReset).where(open);
    if (!asked) return { ok: false, error: "reset_invalid" };
    await lockAccess(tx);
    const [member] = await tx.select({ email: user.email, deactivatedAt: user.deactivatedAt }).from(user).where(eq(user.id, asked.userId)).for("no key update");
    const [link] = await tx.delete(passwordReset).where(open).returning({ userId: passwordReset.userId });
    if (!link || !member || member.deactivatedAt) return { ok: false, error: "reset_invalid" };
    await setCredentialPassword(tx, link.userId, hash);
    await tx.update(user).set({ mustChangePassword: false }).where(eq(user.id, link.userId));
    await endSessionsOf(tx, link.userId);
    await tx.insert(accountEvent).values({ type: "password_reset", actorId: link.userId, targetUserId: link.userId, detail: ip });
    await endOffersOf(tx, link.userId, link.userId);
    return { ok: true, email: member.email };
  });
}

/** Made before the transaction: hashing takes long, and others wait for the lock. */
export async function newTemporaryPassword() {
  const password = createTemporaryPassword();
  return { password, hash: await hashPassword(password) };
}

/** Sets a temporary password, ends every session of the target and what they offered, and asks for a new one at the next sign-in. */
export async function setTemporaryPassword({ tx, id: actorId }: AdminStep, targetId: string, { password, hash }: { password: string; hash: string }): Promise<Result<{ password: string }>> {
  if (actorId === targetId) return { ok: false, error: "self" };
  const [target] = await tx.select({ deactivatedAt: user.deactivatedAt }).from(user).where(eq(user.id, targetId));
  if (!target) return { ok: false, error: "not_found" };
  if (target.deactivatedAt) return { ok: false, error: "inactive" };
  await setCredentialPassword(tx, targetId, hash);
  await tx.update(user).set({ mustChangePassword: true }).where(eq(user.id, targetId));
  await endSessionsOf(tx, targetId);
  await tx.insert(accountEvent).values({ type: "temporary_password_set", actorId, targetUserId: targetId });
  await endOffersOf(tx, targetId, actorId);
  return { ok: true, password };
}

/**
 * Locks a member who is changing their password and says whether what was checked before still holds: the session that
 * asks was not ended, and the password is the one they gave. Otherwise an old password would replace the one a reset set.
 */
async function stillTheirs(tx: Tx, by: SignedIn, hash: string | null) {
  await tx.select({ id: user.id }).from(user).where(eq(user.id, by.id)).for("no key update");
  const [current] = await tx.select({ id: session.id }).from(session).where(and(eq(session.userId, by.id), eq(session.id, by.sessionId), gt(session.expiresAt, new Date())));
  return Boolean(current) && (await currentPasswordHash(by.id, tx)) === hash;
}

/**
 * Own password change: checks the current one and ends every session, also the one that asks: a copy of its cookie would
 * go on working. The caller signs the member in again. What they offered others ends too.
 */
export async function changeOwnPassword(by: SignedIn, current: string, next: string): Promise<Result> {
  const proof = await provePassword(by, current);
  if (!proof.ok) return proof;
  const hash = await hashPassword(next);
  return db.transaction(async (tx) => {
    await lockAccess(tx);
    if (!(await stillTheirs(tx, by, proof.hash))) return { ok: false, error: "unauthorized" };
    await setCredentialPassword(tx, by.id, hash);
    await endSessionsOf(tx, by.id);
    await tx.insert(accountEvent).values({ type: "password_changed", actorId: by.id, targetUserId: by.id });
    await endOffersOf(tx, by.id, by.id);
    return { ok: true };
  });
}

/** Replaces a temporary password; must differ from it. Ends every session, like `changeOwnPassword`. */
export async function replaceTemporaryPassword(by: SignedIn, next: string): Promise<Result> {
  const old = await currentPasswordHash(by.id);
  if (old && (await verifyPassword({ hash: old, password: next }))) return { ok: false, error: "same_as_temporary" };
  const hash = await hashPassword(next);
  return db.transaction(async (tx) => {
    await lockAccess(tx);
    if (!(await stillTheirs(tx, by, old))) return { ok: false, error: "unauthorized" };
    if (!(await temporaryIsFresh(tx, by.id))) return { ok: false, error: "temporary_expired" };
    await setCredentialPassword(tx, by.id, hash);
    await tx.update(user).set({ mustChangePassword: false }).where(eq(user.id, by.id));
    await endSessionsOf(tx, by.id);
    await tx.insert(accountEvent).values({ type: "password_changed", actorId: by.id, targetUserId: by.id, detail: "temporary_replaced" });
    return { ok: true };
  });
}
