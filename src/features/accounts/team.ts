import { and, desc, eq, gt, isNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { TEMPORARY_HOURS } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, invite, user } from "@/platform/db/schema";

export const teamMembers = () =>
  db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      deactivatedAt: user.deactivatedAt,
      lastSignInAt: user.lastSignInAt,
      // A temporary password that ended or ran out: only a new one (or a reset by email) lets them in. Drizzle writes a
      // selected column without its table, which would be the event's own id in here.
      needsPassword: sql<boolean>`${user.mustChangePassword} and coalesce((select e.type = 'temporary_password_ended' or e.created_at < now() - make_interval(hours => ${TEMPORARY_HOURS}::int) from ${accountEvent} e where e.type in ('temporary_password_set', 'temporary_password_ended') and e.target_user_id = "user"."id" order by e.created_at desc limit 1), true)`,
    })
    .from(user)
    .orderBy(user.name);

export const openInvites = () =>
  db
    .select({ id: invite.id, email: invite.email, role: invite.role, expiresAt: invite.expiresAt, createdBy: user.name })
    .from(invite)
    .innerJoin(user, eq(user.id, invite.createdById))
    .where(and(isNull(invite.acceptedAt), isNull(invite.revokedAt), gt(invite.expiresAt, new Date())))
    .orderBy(invite.expiresAt);

/** The history of access, newest first. What somebody has to check stays in sight for 30 days, however much was done since. */
export async function accountEvents() {
  const actor = alias(user, "actor");
  const target = alias(user, "target");
  const latest = (where?: SQL) =>
    db
      .select({
        id: accountEvent.id,
        type: accountEvent.type,
        actor: actor.name,
        target: target.name,
        targetEmail: target.email,
        email: accountEvent.email,
        detail: accountEvent.detail,
        createdAt: accountEvent.createdAt,
      })
      .from(accountEvent)
      .leftJoin(actor, eq(actor.id, accountEvent.actorId))
      .leftJoin(target, eq(target.id, accountEvent.targetUserId))
      .where(where)
      .orderBy(desc(accountEvent.createdAt))
      .limit(50);
  const [events, notices] = await Promise.all([latest(), latest(and(eq(accountEvent.type, "accounts_to_check"), sql`${accountEvent.createdAt} > now() - interval '30 days'`))]);
  const shown = new Set(events.map((e) => e.id));
  return [...events, ...notices.filter((e) => !shown.has(e.id))].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
