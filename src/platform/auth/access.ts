import { verifyPassword } from "better-auth/crypto";
import { and, desc, eq, gt, sql } from "drizzle-orm";
import { db, type Tx } from "@/platform/db/client";
import { account, accountEvent, session, user } from "@/platform/db/schema";
import { allow, giveBack } from "@/platform/net/rate-limit";

// Who may change what, asked in the transaction that changes it. Nothing of Next.js here: the CLI and tests use it too.

export type Result<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };
/** The member and the session behind an action. */
export type SignedIn = { id: string; sessionId: string };

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

const violates = (code: string) =>
  function test(error: unknown): boolean {
    return typeof error === "object" && error !== null && ((error as { code?: string }).code === code || test((error as { cause?: unknown }).cause));
  };
export const isUniqueViolation = violates("23505");
export const isForeignKeyViolation = violates("23503");

const ACCESS_LOCK = 7_310_001;
/**
 * Taken first by everything that ends or gives access, or changes the mail server: such a step reaches other members'
 * passwords, links and invites, and row locks alone would let two of them wait for each other. `making` a link, or using
 * one, only waits for those steps, not for other links.
 */
export const lockAccess = (tx: Tx, making = false) => tx.execute(making ? sql`select pg_advisory_xact_lock_shared(${ACCESS_LOCK})` : sql`select pg_advisory_xact_lock(${ACCESS_LOCK})`);

/** Locks the member against a concurrent removal and checks their session once more; their role when both hold. */
export async function roleIfSignedIn(tx: Tx, by: SignedIn) {
  const [member] = await tx.select({ role: user.role, deactivatedAt: user.deactivatedAt }).from(user).where(eq(user.id, by.id)).for("share");
  if (!member || member.deactivatedAt) return null;
  const [current] = await tx.select({ id: session.id }).from(session).where(and(eq(session.id, by.sessionId), eq(session.userId, by.id), gt(session.expiresAt, new Date())));
  return current ? member.role : null;
}

/** For what outlives its request, like an open stream. */
export const stillSignedIn = async (by: SignedIn) => (await db.transaction((tx) => roleIfSignedIn(tx, by))) !== null;

export async function currentPasswordHash(userId: string, conn: Tx | typeof db = db) {
  const [credential] = await conn
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  return credential?.password ?? null;
}

/** Checks a member's own password before a step a stolen session alone must not take; it is asked again in the transaction. */
export async function provePassword({ id, sessionId }: SignedIn, password: string): Promise<Result<{ hash: string }>> {
  if (!password) return { ok: false, error: "wrong_password" };
  // Also not a way to guess it: counted before the check, so many at once get no more. Per session, so that a stolen one
  // does not use up the member's own tries, and per member, so that several sessions are no more tries than a few.
  // The session's first: once its own tries are used up, it takes none of the member's.
  const keys = [[`password-change:${sessionId}`, 5], [`password-change:all:${id}`, 20]] as const;
  if (!keys.every(([key, limit]) => allow(key, limit, 15 * 60_000))) return { ok: false, error: "rate_limited" };
  const hash = await currentPasswordHash(id);
  if (!hash || !(await verifyPassword({ hash, password }))) return { ok: false, error: "wrong_password" };
  for (const [key] of keys) giveBack(key);
  return { ok: true, hash };
}

declare const checked: unique symbol;
/**
 * An open transaction in which `id` was found to be a signed-in, active admin. Only `adminChange` makes one, so a function
 * that takes it cannot be called without the check.
 */
export type AdminStep = { readonly tx: Tx; readonly id: string; readonly [checked]: true };

class Refused extends Error {
  constructor(readonly result: { ok: false; error: string }) {
    super("refused");
  }
}

/**
 * The only way to a change that is for admins. Under the access lock the actor must still be signed in, active, an admin and,
 * where `password` is given, have the password they typed: what lets somebody in or out, or outlives a session, asks for it
 * (`null` says that this step does not). `shared`: only makes a new link. A refusal by `work` undoes what it wrote.
 */
export async function adminChange<T extends object>(by: SignedIn, { password, shared = false }: { password: string | null; shared?: boolean }, work: (step: AdminStep) => Promise<Result<T>>): Promise<Result<T>> {
  const proof = password === null ? null : await provePassword(by, password);
  if (proof && !proof.ok) return proof;
  try {
    return await db.transaction(async (tx) => {
      await lockAccess(tx, shared);
      const allowed = (await roleIfSignedIn(tx, by)) === "admin" && (!proof || (await currentPasswordHash(by.id, tx)) === proof.hash);
      const result: Result<T> = allowed ? await work({ tx, id: by.id } as AdminStep) : { ok: false, error: "unauthorized" };
      if (!result.ok) throw new Refused(result);
      return result;
    });
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
}

/** How long a temporary password works. */
export const TEMPORARY_HOURS = 72;

/** Whether the temporary password a member has (`mustChangePassword`) was set recently enough to work. */
export async function temporaryIsFresh(tx: Tx, userId: string) {
  const [set] = await tx.select({ at: accountEvent.createdAt }).from(accountEvent).where(and(eq(accountEvent.type, "temporary_password_set"), eq(accountEvent.targetUserId, userId))).orderBy(desc(accountEvent.createdAt)).limit(1);
  return Boolean(set && Date.now() - set.at.getTime() < TEMPORARY_HOURS * 3_600_000);
}
