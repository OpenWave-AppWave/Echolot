import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Locale } from "@/lib/locale";
import { normalized } from "@/lib/normalized";
import { type AdminStep, isUniqueViolation, lockAccess, normalizeEmail, type Result, type SignedIn } from "@/platform/auth/access";
import { db, type Tx } from "@/platform/db/client";
import { account, accountEvent, passwordReset, type Role, session, user } from "@/platform/db/schema";
import { endOffersOf, endSessionsOf, endTemporaryPassword } from "./offers";

/**
 * A member's display name: one line, no links. It appears in invite mail sent from the system address, so it must
 * not be usable to make that mail say something else.
 */
export const memberName = z
  .string()
  .trim()
  .min(1)
  // Ends here: the rules below read the whole name.
  .max(100, { abort: true })
  .regex(/^[^\p{Cc}]+$/u)
  // Mail programs also make links of other full stops ("evil。com") and of IP addresses.
  .refine((name) => !/https?:|www\.|:\/\/|\.(?:com|net|org|io|pl|xyz|top|ru)\b|\d{1,3}(?:\.\d{1,3}){3}/i.test(normalized(name, "NFKC").replace(/[\u3002\uff61]/g, ".")));

/**
 * A name as it goes into mail to somebody outside: mail programs make a link of a full stop between letters
 * ("firma.dev"), and no list of endings names them all.
 */
export const mailName = (name: string) => name.replace(/(?<=[\p{L}\p{N}])([.\u3002\uff0e\uff61])(?=\p{L})/gu, "$1 ");

/** `hash` is made before the transaction: hashing takes long, and others wait for the lock. */
export async function insertMember(tx: Tx, { email, name, hash, role, locale = null }: { email: string; name: string; hash: string; role: Role; locale?: Locale | null }) {
  const id = randomUUID();
  await tx.insert(user).values({ id, email, name, role, locale, emailVerified: true });
  await tx.insert(account).values({ id: randomUUID(), accountId: id, providerId: "credential", userId: id, password: hash });
  return id;
}

/**
 * For the operator at the command line, who needs no permission; the password is already validated. Without a role the
 * first one becomes an admin, as long as no active admin exists.
 */
export async function createMemberAsOperator(input: { email: string; name: string; password: string; role?: Role }): Promise<Result<{ userId: string; role: Role }>> {
  const email = normalizeEmail(input.email);
  const hash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      await lockAccess(tx);
      const [admin] = await tx.select({ id: user.id }).from(user).where(and(eq(user.role, "admin"), isNull(user.deactivatedAt))).limit(1);
      const role = input.role ?? (admin ? "member" : "admin");
      const userId = await insertMember(tx, { email, name: input.name, hash, role });
      await tx.insert(accountEvent).values({ type: "member_created", targetUserId: userId, email, detail: role });
      return { ok: true, userId, role };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "email_taken" };
    throw error;
  }
}

/** Losing the admin role ends what it let the member give; their sessions stay, as the role is read on every request. */
export async function changeRole({ tx, id: actorId }: AdminStep, targetId: string, role: Role): Promise<Result> {
  // The actor stays an active admin and is not the target, so at least one always remains.
  if (actorId === targetId) return { ok: false, error: "self" };
  const [target] = await tx.select({ role: user.role }).from(user).where(eq(user.id, targetId)).for("no key update");
  if (!target) return { ok: false, error: "not_found" };
  if (target.role === role) return { ok: false, error: "role_changed" };
  await tx.update(user).set({ role }).where(eq(user.id, targetId));
  await tx.insert(accountEvent).values({ type: "role_changed", actorId, targetUserId: targetId, detail: role });
  if (role === "member") await endOffersOf(tx, targetId, actorId);
  return { ok: true };
}

export async function deactivateMember({ tx, id: actorId }: AdminStep, targetId: string): Promise<Result> {
  // As in `changeRole`: an active admin always remains.
  if (actorId === targetId) return { ok: false, error: "self" };
  const [target] = await tx
    .update(user)
    .set({ deactivatedAt: new Date() })
    .where(and(eq(user.id, targetId), isNull(user.deactivatedAt)))
    .returning({ temporary: user.mustChangePassword });
  if (!target) return { ok: false, error: "not_found" };
  await endSessionsOf(tx, targetId);
  // A link or temporary password from before must not work again once access is given back.
  await tx.delete(passwordReset).where(eq(passwordReset.userId, targetId));
  await tx.insert(accountEvent).values({ type: "member_deactivated", actorId, targetUserId: targetId });
  if (target.temporary) await endTemporaryPassword(tx, targetId, actorId);
  await endOffersOf(tx, targetId, actorId);
  return { ok: true };
}

/** `role`: the one the admin saw; it may have changed since. */
export async function reactivateMember({ tx, id: actorId }: AdminStep, targetId: string, role: Role): Promise<Result> {
  const [target] = await tx.select({ role: user.role }).from(user).where(and(eq(user.id, targetId), isNotNull(user.deactivatedAt))).for("no key update");
  if (!target) return { ok: false, error: "not_found" };
  if (target.role !== role) return { ok: false, error: "role_changed" };
  await tx.update(user).set({ deactivatedAt: null }).where(eq(user.id, targetId));
  await tx.insert(accountEvent).values({ type: "member_reactivated", actorId, targetUserId: targetId, detail: role });
  return { ok: true };
}

export async function updateProfile(memberId: string, values: { name?: string; locale?: Locale; reduceMotion?: boolean }) {
  await db.update(user).set(values).where(eq(user.id, memberId));
}

export const sessionsOf = (memberId: string) =>
  db
    .select({ id: session.id, createdAt: session.createdAt, updatedAt: session.updatedAt, userAgent: session.userAgent })
    .from(session)
    .where(and(eq(session.userId, memberId), gt(session.expiresAt, new Date())))
    .orderBy(desc(session.updatedAt));

/** Ends one of the member's own other sessions; this one ends by signing out. */
export async function endSession(by: SignedIn, sessionId: string): Promise<Result> {
  if (sessionId === by.sessionId) return { ok: false, error: "self" };
  const [ended] = await db.delete(session).where(and(eq(session.id, sessionId), eq(session.userId, by.id))).returning({ id: session.id });
  return ended ? { ok: true } : { ok: false, error: "not_found" };
}
