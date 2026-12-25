import { hashPassword } from "better-auth/crypto";
import { and, eq, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { Tx } from "@/platform/db/client";
import { account, accountEvent, appSetting, connectLink, invite, passwordReset, session, user } from "@/platform/db/schema";
import { SYSTEM_SMTP } from "@/platform/providers/mail/system-mail";
import { createTemporaryPassword } from "@/platform/auth/tokens";

// What ends when a member loses access, the admin role or their password. Always inside a transaction that holds
// `lockAccess`: these steps reach other members' rows.

export async function setCredentialPassword(tx: Tx, userId: string, hash: string) {
  // The member first, always: a sign-in that is being finished waits here, and then sees the new password.
  await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("no key update");
  await tx
    .update(account)
    .set({ password: hash, updatedAt: new Date() })
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")));
  // Any password change ends reset links still in someone's mailbox.
  await tx.delete(passwordReset).where(eq(passwordReset.userId, userId));
}

export const endSessionsOf = (tx: Tx, memberId: string) => tx.delete(session).where(eq(session.userId, memberId));

/** Whoever got into an account could have invited themselves: what the member offered others ends with their password. */
export async function endOffersOf(tx: Tx, memberId: string, actorId: string) {
  await revokeInvites(tx, actorId, eq(invite.createdById, memberId));
  await tx.update(connectLink).set({ revokedAt: new Date() }).where(and(eq(connectLink.createdBy, memberId), isNull(connectLink.usedAt), isNull(connectLink.revokedAt)));
  await endTemporaryPasswordsBy(tx, memberId, actorId);
  await distrustMailServerOf(tx, memberId, actorId);
  await noteAccountsOf(tx, memberId, actorId);
}

async function revokeInvites(tx: Tx, actorId: string, which?: SQL) {
  const revoked = await tx
    .update(invite)
    .set({ revokedAt: new Date(), revokedById: actorId })
    .where(and(which, isNull(invite.acceptedAt), isNull(invite.revokedAt)))
    .returning({ id: invite.id, email: invite.email });
  if (revoked.length) await tx.insert(accountEvent).values(revoked.map((r) => ({ type: "invite_revoked" as const, actorId, inviteId: r.id, email: r.email })));
}

/** Ends every reset link and open invite: a mail server or mailbox the team no longer uses may have carried them. */
export async function endMailedLinks(tx: Tx, actorId: string) {
  await tx.delete(passwordReset);
  await revokeInvites(tx, actorId);
}

/** A temporary password nobody replaced stops working: the person gets a new one or a reset link. */
export async function endTemporaryPassword(tx: Tx, memberId: string, actorId: string) {
  await setCredentialPassword(tx, memberId, await hashPassword(createTemporaryPassword()));
  await endSessionsOf(tx, memberId);
  await tx.insert(accountEvent).values({ type: "temporary_password_ended", actorId, targetUserId: memberId });
}

/** Whoever set a temporary password knows it. One that has ended already is not ended again. */
async function endTemporaryPasswordsBy(tx: Tx, memberId: string, actorId: string) {
  const setBy = sql`(select case when e.type = 'temporary_password_set' then e.actor_id end from ${accountEvent} e where e.type in ('temporary_password_set', 'temporary_password_ended') and e.target_user_id = ${user.id} order by e.created_at desc limit 1)`;
  const people = await tx.select({ id: user.id }).from(user).where(and(eq(user.mustChangePassword, true), ne(user.id, memberId), sql`${setBy} = ${memberId}`)).orderBy(user.id);
  for (const { id } of people) await endTemporaryPassword(tx, id, actorId);
}

/**
 * Every reset link and invite goes through the system mail server, so whoever chose it can become any member. When the
 * one who answers for it (`updated_by_id`) loses access or the admin role, or changes their password, nothing is sent
 * through it until an admin confirms it (`confirmSmtp`), and the links it may have carried end.
 */
async function distrustMailServerOf(tx: Tx, memberId: string, actorId: string) {
  const [server] = await tx
    .update(appSetting)
    .set({ value: sql`jsonb_set(${appSetting.value}::jsonb, '{trusted}', 'false')::text` })
    .where(and(eq(appSetting.name, SYSTEM_SMTP), eq(appSetting.updatedById, memberId), sql`${appSetting.value}::jsonb->>'trusted' = 'true'`))
    .returning({ host: sql<string>`${appSetting.value}::jsonb->>'host'` });
  if (!server) return;
  await tx.insert(accountEvent).values({ type: "smtp_unconfirmed", actorId, targetUserId: memberId, detail: server.host });
  await endMailedLinks(tx, actorId);
}

/** What a "check them" notice lists at most, in characters. */
const NAMES_MAX = 4000;

/**
 * Accounts the member could still be in, closed ones too: they gave them access back, set the temporary password that was
 * then replaced, or in the last 30 days made the invite or answered for the mail server that carried the invite or the
 * reset link; nobody can tell who used it. Only a later password that did not pass through them settles it. And everybody
 * they made an admin, until somebody else decides on that role.
 */
async function noteAccountsOf(tx: Tx, memberId: string, actorId: string) {
  const answeredAt = (at: SQL) => sql`(select case when m.type in ('smtp_saved', 'smtp_confirmed') then m.actor_id end from ${accountEvent} m where m.type in ('smtp_saved', 'smtp_confirmed', 'smtp_removed', 'smtp_unconfirmed') and m.created_at <= ${at} order by m.created_at desc limit 1)`;
  const settledAfter = (at: SQL) => sql`exists (select 1 from ${accountEvent} l where l.target_user_id = ${user.id} and l.created_at > ${at} and (l.type = 'password_reset' or (l.type = 'temporary_password_set' and l.actor_id <> ${memberId})))`;
  const knew = sql`exists (select 1 from ${accountEvent} e where e.target_user_id = ${user.id} and ((e.type in ('temporary_password_set', 'member_reactivated') and e.actor_id = ${memberId}) or (e.type = 'password_reset' and e.created_at > now() - interval '30 days' and ${answeredAt(sql`e.created_at`)} = ${memberId})) and not ${settledAfter(sql`e.created_at`)})`;
  const joined = sql`exists (select 1 from ${invite} i where i.email = ${user.email} and i.accepted_at > now() - interval '30 days' and (i.created_by_id = ${memberId} or ${answeredAt(sql`i.accepted_at`)} = ${memberId}) and not ${settledAfter(sql`i.accepted_at`)})`;
  const promoted = sql`(${user.role} = 'admin' and (select e.actor_id from ${accountEvent} e where e.target_user_id = ${user.id} and e.type = 'role_changed' order by e.created_at desc limit 1) = ${memberId})`;
  const accounts = await tx
    .select({ name: user.name })
    .from(user)
    .where(and(ne(user.id, memberId), or(and(eq(user.mustChangePassword, false), or(knew, joined)), promoted)))
    .orderBy(user.name);
  if (accounts.length) await tx.insert(accountEvent).values({ type: "accounts_to_check", actorId, targetUserId: memberId, detail: accounts.map((a) => a.name).join(", ").slice(0, NAMES_MAX) });
}
