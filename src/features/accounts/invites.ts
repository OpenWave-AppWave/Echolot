import { hashPassword } from "better-auth/crypto";
import { and, eq, gt, isNull, lte } from "drizzle-orm";
import type { Locale } from "@/lib/locale";
import { type AdminStep, isUniqueViolation, lockAccess, normalizeEmail, type Result } from "@/platform/auth/access";
import { createInviteToken, hashInviteToken } from "@/platform/auth/tokens";
import { db } from "@/platform/db/client";
import { accountEvent, invite, type Role, user } from "@/platform/db/schema";
import { insertMember } from "./members";

const INVITE_TTL_MS = 48 * 60 * 60 * 1000;

/** Call it with `shared`: links do not wait for each other. */
export async function createInvite({ tx, id: actorId }: AdminStep, address: string, role: Role): Promise<Result<{ token: string; expiresAt: Date }>> {
  const email = normalizeEmail(address);
  const [member] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
  if (member) return { ok: false, error: "already_member" };
  const now = new Date();
  await tx
    .update(invite)
    .set({ revokedAt: now })
    .where(and(eq(invite.email, email), isNull(invite.acceptedAt), isNull(invite.revokedAt), lte(invite.expiresAt, now)));
  const { token, tokenHash } = createInviteToken();
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  const [created] = await tx.insert(invite).values({ email, role, tokenHash, createdById: actorId, expiresAt }).onConflictDoNothing().returning({ id: invite.id });
  if (!created) return { ok: false, error: "invite_open" };
  await tx.insert(accountEvent).values({ type: "invite_created", actorId, inviteId: created.id, email, detail: role });
  return { ok: true, token, expiresAt };
}

export async function revokeInvite({ tx, id: actorId }: AdminStep, inviteId: string): Promise<Result> {
  const [revoked] = await tx
    .update(invite)
    .set({ revokedAt: new Date(), revokedById: actorId })
    .where(and(eq(invite.id, inviteId), isNull(invite.acceptedAt), isNull(invite.revokedAt)))
    .returning({ id: invite.id, email: invite.email });
  if (!revoked) return { ok: false, error: "not_found" };
  await tx.insert(accountEvent).values({ type: "invite_revoked", actorId, inviteId: revoked.id, email: revoked.email });
  return { ok: true };
}

const openWith = (token: string) => and(eq(invite.tokenHash, hashInviteToken(token)), isNull(invite.acceptedAt), isNull(invite.revokedAt), gt(invite.expiresAt, new Date()));

/** The open, unexpired invite behind a link, or null. */
export async function findOpenInvite(token: string) {
  const [found] = await db.select({ email: invite.email, role: invite.role, expiresAt: invite.expiresAt }).from(invite).where(openWith(token));
  return found ?? null;
}

/**
 * Uses the invite up and makes the member in one step; a revoke at the same time, or a second accept, gets
 * `invite_invalid`. The role is the invite's own. `locale`: the language of the invite's page.
 */
export async function acceptInvite(token: string, name: string, password: string, locale: Locale | null = null): Promise<Result<{ email: string }>> {
  const hash = await hashPassword(password);
  try {
    return await db.transaction(async (tx) => {
      await lockAccess(tx, true);
      const [used] = await tx.update(invite).set({ acceptedAt: new Date() }).where(openWith(token)).returning({ id: invite.id, email: invite.email, role: invite.role });
      if (!used) return { ok: false, error: "invite_invalid" };
      const userId = await insertMember(tx, { email: used.email, name, hash, role: used.role, locale });
      await tx.update(invite).set({ acceptedUserId: userId }).where(eq(invite.id, used.id));
      await tx.insert(accountEvent).values({ type: "invite_accepted", actorId: userId, targetUserId: userId, inviteId: used.id, email: used.email, detail: used.role });
      return { ok: true, email: used.email };
    });
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: "already_member" };
    throw error;
  }
}
