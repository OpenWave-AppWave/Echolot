import { randomUUID } from "node:crypto";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { adminChange } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, connectLink, invite as invites, session, user } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { address, fresh, giveTemporary, invite, must, type Person, person, remove, restore, setRole, signedIn, step } from "./fixtures";
import { acceptInvite, findOpenInvite, revokeInvite } from "./invites";
import { changeRole, createMemberAsOperator, deactivateMember, endSession, sessionsOf } from "./members";
import { accountEvents, teamMembers } from "./team";

const refused = { ok: false, error: "unauthorized" };
const row = async (p: Person) => (await db.select().from(user).where(eq(user.id, p.id)))[0];
const eventsAbout = (p: Person) => db.select({ type: accountEvent.type, detail: accountEvent.detail, actorId: accountEvent.actorId }).from(accountEvent).where(eq(accountEvent.targetUserId, p.id));

afterAll(() => db.$client.end());

describe("two admins at once", () => {
  // SC-003. Without the own password: hashing would only make the race slower to start.
  it.each([
    ["removing each other", (target: Person) => (s: Parameters<typeof deactivateMember>[0]) => deactivateMember(s, target.id)],
    ["taking each other's role", (target: Person) => (s: Parameters<typeof deactivateMember>[0]) => changeRole(s, target.id, "member")],
  ])("%s: one wins, 100 times", async (_name, act) => {
    for (let i = 0; i < 100; i++) {
      const [a, b] = [await person("a"), await person("b")];
      const results = await Promise.all([step(a, act(b), { password: null }), step(b, act(a), { password: null })]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
      expect(results.find((r) => !r.ok)).toEqual(refused);
      const left = (await Promise.all([row(a), row(b)])).filter((p) => p.role === "admin" && !p.deactivatedAt);
      expect(left).toHaveLength(1);
    }
    // Two hundred accounts with hashed passwords take about 30 s, more on a busy machine.
  }, 180_000);

  it("acting on each other in different ways does not deadlock", async () => {
    const [a, b] = [await person("a"), await person("b")];
    const results = await Promise.all([giveTemporary(a, b), remove(b, a)]);
    expect(results.every((r) => r.ok || r.error === "unauthorized" || r.error === "wrong_password")).toBe(true);
  });
});

describe("who may change access", () => {
  it("a member, somebody removed, an ended session and a wrong password may not", async () => {
    const [member, gone, admin, target] = [await person("member", "member"), await person("gone"), await person("admin"), await person("target", "member")];
    must(await remove(admin, gone));
    for (const by of [member, gone]) {
      expect(await invite(by, address("x"))).toEqual(refused);
      expect(await setRole(by, target, "admin")).toEqual(refused);
      expect(await remove(by, target)).toEqual(refused);
      expect(await restore(by, gone)).toEqual(refused);
      expect((await giveTemporary(by, target)).ok).toBe(false);
    }
    const ended = { id: admin.id, sessionId: "ended" };
    expect(await adminChange(ended, { password: admin.password }, (s) => deactivateMember(s, target.id))).toEqual(refused);
    const expired = await signedIn(admin);
    await db.update(session).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(session.id, expired.sessionId));
    expect(await adminChange(expired, { password: null }, (s) => deactivateMember(s, target.id))).toEqual(refused);
    // Somebody else's session is not one's own.
    expect(await adminChange({ id: admin.id, sessionId: (await signedIn(member)).sessionId }, { password: null }, (s) => deactivateMember(s, target.id))).toEqual(refused);
    expect(await step(admin, (s) => deactivateMember(s, target.id), { password: "stolen-cookie-only" })).toEqual({ ok: false, error: "wrong_password" });
    expect(await row(target)).toMatchObject({ role: "member", deactivatedAt: null });
  });

  it("a refusal undoes what the step wrote before it", async () => {
    const [admin, target] = [await person("admin"), await person("target", "member")];
    const result = await step(admin, async (s) => {
      must(await deactivateMember(s, target.id));
      return { ok: false, error: "not_found" };
    });
    expect(result).toEqual({ ok: false, error: "not_found" });
    expect((await row(target)).deactivatedAt).toBeNull();
  });

  it("nobody changes their own role or access", async () => {
    const admin = await person("self");
    const self = { ok: false, error: "self" };
    expect(await remove(admin, admin)).toEqual(self);
    expect(await setRole(admin, admin, "member")).toEqual(self);
    expect(await giveTemporary(admin, admin)).toEqual(self);
  });
});

describe("removing and restoring access", () => {
  it("ends sessions, open invites, a temporary password they had and those they set, and writes it down", async () => {
    const [admin, target, helped] = [await person("admin"), await person("target"), await person("helped", "member")];
    const invited = address("invitee");
    must(await invite(target, invited));
    const { id: siteId } = await newSite(`${randomUUID()}.example`);
    await db.insert(connectLink).values({ siteId, tokenHash: randomUUID(), createdBy: target.id, expiresAt: new Date(Date.now() + 3_600_000) });
    must(await giveTemporary(target, helped));
    must(await giveTemporary(admin, target));
    await signedIn(target);
    expect(await remove(admin, target)).toEqual({ ok: true });
    expect(await db.$count(session, eq(session.userId, target.id))).toBe(0);
    expect((await db.select().from(invites).where(eq(invites.email, invited)))[0].revokedAt).not.toBeNull();
    expect((await db.select().from(connectLink).where(eq(connectLink.siteId, siteId)))[0].revokedAt).not.toBeNull();
    const types = async (p: Person) => (await eventsAbout(p)).map((e) => e.type);
    expect(await types(target)).toEqual(expect.arrayContaining(["temporary_password_set", "member_deactivated", "temporary_password_ended"]));
    expect(await types(helped)).toEqual(["temporary_password_set", "temporary_password_ended"]);
  });

  it("gives back the role the admin saw, or nothing", async () => {
    const [admin, target] = [await person("admin"), await person("target", "member")];
    must(await remove(admin, target));
    expect(await restore(admin, target, "admin")).toEqual({ ok: false, error: "role_changed" });
    expect((await row(target)).deactivatedAt).not.toBeNull();
    expect(await restore(admin, target, "member")).toEqual({ ok: true });
    expect(await row(target)).toMatchObject({ deactivatedAt: null, role: "member" });
    expect(await restore(admin, target, "member")).toEqual({ ok: false, error: "not_found" });
    must(await remove(admin, target));
    expect(await giveTemporary(admin, target)).toEqual({ ok: false, error: "inactive" });
  });
});

describe("roles", () => {
  it("losing the admin role ends what it let them give, and leaves them signed in", async () => {
    const [admin, target, helped, promoted] = [await person("admin"), await person("target"), await person("helped", "member"), await person("Promoted", "member")];
    const invited = must(await invite(target, address("late"), "admin"));
    must(await giveTemporary(target, helped));
    must(await setRole(target, promoted, "admin"));
    const { sessionId } = await signedIn(target);
    expect(await setRole(admin, target, "member")).toEqual({ ok: true });
    expect(await findOpenInvite(invited.token)).toBeNull();
    expect(await acceptInvite(invited.token, "Late", fresh())).toEqual({ ok: false, error: "invite_invalid" });
    expect((await eventsAbout(helped)).map((e) => e.type)).toContain("temporary_password_ended");
    expect(await db.$count(session, eq(session.id, sessionId))).toBe(1);
    expect(await invite(target, address("later"))).toEqual(refused);
    // Whom they made an admin is for somebody else to look at.
    expect(await eventsAbout(target)).toEqual(expect.arrayContaining([expect.objectContaining({ type: "role_changed", detail: "member" }), expect.objectContaining({ type: "accounts_to_check", detail: "Promoted" })]));
    expect(await setRole(admin, target, "member")).toEqual({ ok: false, error: "role_changed" });
  });

  it("the command line makes the first person an admin, and later ones members", async () => {
    const others = and(eq(user.role, "admin"), isNull(user.deactivatedAt));
    const active = await db.select({ id: user.id }).from(user).where(others);
    await db.update(user).set({ deactivatedAt: new Date() }).where(others);
    const make = (name: string, role?: "admin") => createMemberAsOperator({ email: address(name).toUpperCase(), name, password: fresh(), role });
    // At once: one of them is the first.
    const both = (await Promise.all([make("first"), make("second")])).map((r) => must(r).role).sort();
    expect(both).toEqual(["admin", "member"]);
    expect(must(await make("third", "admin")).role).toBe("admin");
    for (const { id } of active) await db.update(user).set({ deactivatedAt: null }).where(eq(user.id, id));
    const taken = await person("taken");
    expect(await createMemberAsOperator({ email: taken.email.toUpperCase(), name: "Again", password: fresh() })).toEqual({ ok: false, error: "email_taken" });
  });
});

describe("invites", () => {
  it("bring in the invited address, whatever its case, with the invited role and the page's language", async () => {
    const admin = await person("admin");
    for (const role of ["admin", "member"] as const) {
      const email = address("Bound");
      const { token } = must(await invite(admin, email.toUpperCase(), role));
      expect(await acceptInvite(token, "Bound", fresh(), "pl")).toEqual({ ok: true, email });
      expect((await db.select().from(user).where(eq(user.email, email)))[0]).toMatchObject({ role, locale: "pl" });
      expect(await invite(admin, email.toUpperCase())).toEqual({ ok: false, error: "already_member" });
    }
  });

  it("work once, also when used twice at the same moment", async () => {
    const { token } = must(await invite(await person("admin"), address("twice")));
    const results = await Promise.all(["One", "Two"].map((name) => acceptInvite(token, name, fresh())));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toEqual({ ok: false, error: "invite_invalid" });
  });

  it("used and withdrawn at once have one winner", async () => {
    const [admin, email] = [await person("admin"), address("race")];
    const { token } = must(await invite(admin, email));
    const [open] = await db.select().from(invites).where(eq(invites.email, email));
    const [accepted, revoked] = await Promise.all([acceptInvite(token, "Racer", fresh()), step(admin, (s) => revokeInvite(s, open.id), { shared: true, password: null })]);
    expect([accepted.ok, revoked.ok].filter(Boolean)).toHaveLength(1);
    expect(await db.$count(user, eq(user.email, email))).toBe(accepted.ok ? 1 : 0);
  });

  it("one is open per address; an expired one works no more and does not stand in the way", async () => {
    const [admin, email] = [await person("admin"), address("expired")];
    const first = must(await invite(admin, email));
    expect(await invite(admin, email)).toEqual({ ok: false, error: "invite_open" });
    await db.update(invites).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(invites.email, email));
    expect(await findOpenInvite(first.token)).toBeNull();
    expect(await acceptInvite(first.token, "Late", fresh())).toEqual({ ok: false, error: "invite_invalid" });
    expect((await invite(admin, email)).ok).toBe(true);
  });

  it("are stored without their token", async () => {
    const email = address("hash");
    const { token } = must(await invite(await person("admin"), email));
    expect(JSON.stringify(await db.select().from(invites).where(eq(invites.email, email)))).not.toContain(token);
  });
});

describe("own sessions", () => {
  it("are listed while they last; one's own others can be ended, nobody else's", async () => {
    const [me, other] = [await person("me", "member"), await person("other", "member")];
    const [here, there, theirs, old] = [await signedIn(me), await signedIn(me), await signedIn(other), await signedIn(me)];
    await db.update(session).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(session.id, old.sessionId));
    expect((await sessionsOf(me.id)).map((s) => s.id).sort()).toEqual([here.sessionId, there.sessionId].sort());
    expect(await endSession(here, theirs.sessionId)).toEqual({ ok: false, error: "not_found" });
    expect(await endSession(here, here.sessionId)).toEqual({ ok: false, error: "self" });
    expect(await endSession(here, there.sessionId)).toEqual({ ok: true });
    expect((await sessionsOf(me.id)).map((s) => s.id)).toEqual([here.sessionId]);
    expect(await db.$count(session, eq(session.userId, other.id))).toBe(1);
  });
});

describe("the history", () => {
  it("cannot be changed or deleted", async () => {
    must(await remove(await person("admin"), await person("target")));
    for (const change of [sql`update account_event set detail = 'x'`, sql`delete from account_event`, sql`truncate account_event`, sql`truncate account_event cascade`]) await expect(db.execute(change)).rejects.toThrow();
    expect(await db.$count(accountEvent)).toBeGreaterThan(0);
  });

  it("shows the newest first, and what is to be checked however much was done since", async () => {
    const [admin, target, let_in] = [await person("admin"), await person("target"), await person("Let in", "member")];
    must(await remove(admin, let_in));
    must(await restore(target, let_in, "member"));
    must(await remove(admin, target));
    await db.insert(accountEvent).values(Array.from({ length: 60 }, () => ({ type: "password_reset_requested" as const, targetUserId: admin.id })));
    const events = await accountEvents();
    expect(events[0].type).toBe("password_reset_requested");
    expect(events.filter((e) => e.type === "accounts_to_check" && e.targetEmail === target.email)).toEqual([expect.objectContaining({ detail: "Let in" })]);
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
  });

  it("the team list says whose temporary password no longer works", async () => {
    const [admin, setter, mine, others] = [await person("admin"), await person("setter"), await person("mine", "member"), await person("others", "member")];
    must(await giveTemporary(setter, mine));
    must(await giveTemporary(admin, others));
    must(await remove(admin, setter));
    const shown = (await teamMembers()).filter((m) => m.needsPassword).map((m) => m.id);
    expect(shown).toContain(mine.id);
    expect(shown).not.toContain(others.id);
    expect(await db.$count(user, and(eq(user.id, mine.id), ne(user.mustChangePassword, true)))).toBe(0);
  });
});
