import { randomBytes } from "node:crypto";
import { and, eq, gte, isNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminChange, provePassword } from "@/platform/auth/access";
import { hashInviteToken } from "@/platform/auth/tokens";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, invite as invites, session, user } from "@/platform/db/schema";
import type { Credentials, MailServer } from "@/platform/providers/mail/connection";
import { sendSystemMail, smtpConfigured } from "@/platform/providers/mail/system-mail";
import { fresh, giveTemporary, invite, must, type Person, person, remove, restore, setRole, signedIn, step } from "./fixtures";
import { acceptInvite, findOpenInvite } from "./invites";
import { clearSmtp, confirmSmtp, saveSmtp, smtpStatus } from "./mail-server";
import { changeOwnPassword, findOpenReset, replaceTemporaryPassword, requestPasswordReset, resetPassword } from "./passwords";
import { accountEvents, teamMembers } from "./team";

/** What each server was given: whoever runs it reads all of it. */
const carried: { host: string; to: string; text: string }[] = [];
vi.mock("@/platform/providers/mail/connection", async (original) => ({
  ...(await original<object>()),
  createSmtpTransport: async ({ host }: { host: string }) => ({ sendMail: async (m: { to: string; text: string }) => (host.startsWith("slow.") ? new Promise(() => {}) : void carried.push({ host, to: m.to, text: m.text })), close: () => {} }),
}));

const IP = "192.0.2.1";
const server = (host: string) => ({ host, port: 587, username: "u", password: "server-secret", fromEmail: `no-reply@${host}`, fromName: "Echolot" });
const settings = { host: "smtp.postmark.example", port: 587, username: "token-user", fromEmail: "no-reply@firma.example", fromName: "Echolot" };
const works = async () => null;
const save = async (who: Person, host: string) => saveSmtp(server(host), await signedIn(who), who.password, works);
const confirm = async (who: Person, password = who.password) => {
  const seen = (await smtpStatus())!.updatedAt.toISOString();
  return step(who, (s) => confirmSmtp(s, seen), { password });
};
/** What the public form does for an address, then the token its mail carried on `host`. */
const askForReset = async (email: string) => {
  if (!(await smtpConfigured())) return;
  const link = await requestPasswordReset(email, IP);
  if (link) await sendSystemMail({ to: link.email, subject: "Reset", text: link.token });
};
const caught = (host: string, to: string) => carried.findLast((m) => m.host === host && m.to === to)?.text;

let [thief, victim, admin]: Person[] = [];
beforeEach(async () => {
  await db.delete(appSetting).where(eq(appSetting.name, "system_smtp"));
  [thief, victim, admin] = [await person("thief"), await person("victim"), await person("admin")];
  carried.length = 0;
});
afterAll(() => db.$client.end());

const ends = {
  "a removal": async (p: Person) => void must(await remove(admin, p)),
  "a change of role": async (p: Person) => void must(await setRole(admin, p, "member")),
  "a temporary password": async (p: Person) => void must(await giveTemporary(admin, p)),
  "their own password change": async (p: Person) => {
    const old = p.password;
    p.password = fresh();
    must(await changeOwnPassword(await signedIn(p), old, p.password));
  },
  "a reset": async (p: Person) => {
    const link = await requestPasswordReset(p.email, IP);
    p.password = fresh();
    must(await resetPassword(link!.token, p.password, IP));
  },
};

it("is saved only after a login, keeps its password only for the same server and never shows it", async () => {
  const seen: { server: MailServer; credentials: Credentials }[] = [];
  const tester = async (server: MailServer, credentials: Credentials) => {
    seen.push({ server, credentials });
    return credentials.username === "wrong" ? ("wrong_password" as const) : null;
  };

  expect(await saveSmtp({ ...settings, username: "wrong", password: "secret-1" }, await signedIn(admin), admin.password, tester)).toEqual({ ok: false, error: "connection", detail: "wrong_password" });
  expect(await smtpConfigured()).toBe(false);
  expect(await saveSmtp({ ...settings, password: "" }, await signedIn(admin), admin.password, tester)).toEqual({ ok: false, error: "smtp_password_required" });

  expect(await saveSmtp({ ...settings, password: "secret-1" }, await signedIn(admin), admin.password, tester)).toEqual({ ok: true });
  const [row] = await db.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.name, "system_smtp"));
  expect(row.value).not.toContain("secret-1");
  expect(await smtpStatus()).toMatchObject({ ...settings, updatedBy: "admin" });
  expect(JSON.stringify(await smtpStatus())).not.toContain("password");

  // Same server and login: the stored password is reused.
  expect(await saveSmtp({ ...settings, fromName: "Team", password: "" }, await signedIn(admin), admin.password, tester)).toEqual({ ok: true });
  expect(seen.at(-1)?.credentials).toEqual({ username: "token-user", password: "secret-1" });
  // Another server: the stored password is never sent there.
  const before = seen.length;
  expect(await saveSmtp({ ...settings, host: "smtp.other.example", password: "" }, await signedIn(admin), admin.password, tester)).toEqual({ ok: false, error: "smtp_password_required" });
  expect(seen).toHaveLength(before);

  // Removed while the server answered: the stored password does not come back.
  const removedMeanwhile = async () => (await clearSmtp(await signedIn(admin), admin.password), null);
  expect(await saveSmtp({ ...settings, password: "" }, await signedIn(admin), admin.password, removedMeanwhile)).toEqual({ ok: false, error: "smtp_changed" });
  expect(await smtpStatus()).toBeNull();
  expect(await smtpConfigured()).toBe(false);
  const events = await db.select({ type: accountEvent.type, detail: accountEvent.detail }).from(accountEvent).where(eq(accountEvent.actorId, admin.id));
  expect(events.map((e) => e.type).filter((type) => type.startsWith("smtp_")).sort()).toEqual(["smtp_removed", "smtp_saved", "smtp_saved"]);
  expect(events.every((e) => !e.detail?.includes("secret"))).toBe(true);
});

describe.each(Object.entries(ends))("a mail server whose admin lost access by %s", (_name, end) => {
  it("carries no reset link or invite, and the ones it had open nothing", async () => {
    expect(await save(thief, "smtp.thief.example")).toEqual({ ok: true });
    // Asked for while it was trusted, kept for later.
    await askForReset(victim.email);
    const early = caught("smtp.thief.example", victim.email);
    const invited = await invite(admin, `new.${victim.email}`);
    if (!invited.ok) throw new Error(invited.error);
    expect(early).toBeTruthy();

    await end(thief);
    carried.length = 0;
    await askForReset(victim.email);
    expect(await sendSystemMail({ to: "x@example.com", subject: "Invite", text: "link" })).toBe("unconfirmed");
    expect(carried).toEqual([]);
    expect(await resetPassword(early!, fresh(), IP)).toEqual({ ok: false, error: "reset_invalid" });
    expect(await acceptInvite(invited.token, "Thief", fresh())).toEqual({ ok: false, error: "invite_invalid" });
    expect(await smtpStatus()).toMatchObject({ host: "smtp.thief.example", trusted: false });
    const events = await db.select({ type: accountEvent.type, detail: accountEvent.detail }).from(accountEvent).where(and(eq(accountEvent.targetUserId, thief.id), eq(accountEvent.type, "smtp_unconfirmed")));
    expect(events).toEqual([{ type: "smtp_unconfirmed", detail: "smtp.thief.example" }]);
  });
});

it("goes on when somebody else loses access", async () => {
  await save(admin, "smtp.team.example");
  await remove(admin, thief);
  expect(await smtpConfigured()).toBe(true);
});

it("is confirmed with one's own password, for the server that was seen, and then follows whoever confirmed it", async () => {
  await save(thief, "smtp.team.example");
  const seen = (await smtpStatus())!.updatedAt.toISOString();
  await remove(admin, thief);
  expect(await confirm(victim, "wrong-password-1")).toEqual({ ok: false, error: "wrong_password" });
  expect(await step(victim, (s) => confirmSmtp(s, new Date(0).toISOString()))).toEqual({ ok: false, error: "smtp_changed" });
  expect(await adminChange({ id: victim.id, sessionId: "ended" }, { password: victim.password }, (s) => confirmSmtp(s, seen))).toEqual({ ok: false, error: "unauthorized" });
  expect(await smtpConfigured()).toBe(false);
  expect(await confirm(victim)).toEqual({ ok: true });
  expect(await smtpConfigured()).toBe(true);
  await restore(admin, thief);
  await remove(admin, thief);
  expect(await smtpConfigured()).toBe(true);
  await remove(admin, victim);
  expect(await smtpConfigured()).toBe(false);
});

it("is saved only with one's own password, and the admins hear of it through the server they had", async () => {
  await save(admin, "smtp.team.example");
  expect(carried).toEqual([]);
  expect(await saveSmtp(server("smtp.thief.example"), await signedIn(thief), "stolen-cookie-only", works)).toEqual({ ok: false, error: "wrong_password" });
  expect(await smtpStatus()).toMatchObject({ host: "smtp.team.example" });
  // The same server saved again is no news.
  await save(admin, "smtp.team.example");
  expect(carried).toEqual([]);

  await save(thief, "smtp.thief.example");
  const admins = await db.$count(user, and(isNull(user.deactivatedAt), eq(user.role, "admin")));
  expect(carried).toHaveLength(admins);
  expect(new Set(carried.map((m) => m.host))).toEqual(new Set(["smtp.team.example"]));
  expect(caught("smtp.team.example", admin.email)).toMatch(/thief[^]*smtp\.thief\.example/);
  carried.length = 0;
  await clearSmtp(await signedIn(admin), admin.password);
  expect(new Set(carried.map((m) => m.host))).toEqual(new Set(["smtp.thief.example"]));
});

it("the admins hear of another server also when whoever saves it made the last one wait for confirmation", async () => {
  await save(admin, "smtp.team.example");
  // Answers for the same server, stops it with a password change of their own, then saves another.
  await save(thief, "smtp.team.example");
  await ends["their own password change"](thief);
  expect(await smtpStatus()).toMatchObject({ trusted: false });
  carried.length = 0;
  await save(thief, "smtp.thief.example");
  expect(caught("smtp.team.example", admin.email)).toContain("smtp.thief.example");
});

it("links that went through a server end when it is replaced or removed, not when only its sender changes", async () => {
  const links = async () => {
    await askForReset(victim.email);
    const invited = await invite(victim, `${randomBytes(4).toString("hex")}.${victim.email}`);
    if (!invited.ok) throw new Error(invited.error);
    return { reset: caught((await smtpStatus())!.host, victim.email)!, invite: invited.token };
  };
  const open = async (l: { reset: string; invite: string }) => [Boolean(await findOpenReset(l.reset)), Boolean(await findOpenInvite(l.invite))];
  await save(admin, "smtp.team.example");
  let sent = await links();
  await saveSmtp({ ...server("smtp.team.example"), fromEmail: "other@team.example" }, await signedIn(admin), admin.password, works);
  expect(await open(sent)).toEqual([true, true]);
  // Saved again since they went out: they end all the same. Another login on the same host is another mailbox.
  const before = sent;
  sent = await links();
  await saveSmtp({ ...server("smtp.team.example"), username: "other-mailbox" }, await signedIn(admin), admin.password, works);
  expect([...(await open(before)), ...(await open(sent))]).toEqual([false, false, false, false]);
  sent = await links();
  await save(admin, "smtp.other.example");
  expect(await open(sent)).toEqual([false, false]);
  sent = await links();
  await clearSmtp(await signedIn(admin), admin.password);
  expect(await open(sent)).toEqual([false, false]);
});

describe.each(Object.entries(ends))("a temporary password set by somebody who lost access by %s", (_name, end) => {
  it("stops working while it was not replaced, and only that one", async () => {
    const [mine, others] = [await person("new"), await person("other")];
    const set = await giveTemporary(thief, mine);
    const kept = await giveTemporary(admin, others);
    if (!set.ok || !kept.ok) throw new Error("temporary");
    const { sessionId } = await signedIn(mine);
    await end(thief);
    expect(await provePassword({ id: mine.id, sessionId: mine.id }, set.password)).toEqual({ ok: false, error: "wrong_password" });
    expect(await db.$count(session, eq(session.id, sessionId))).toBe(0);
    expect(await provePassword({ id: others.id, sessionId: others.id }, kept.password)).toMatchObject({ ok: true });
    const shown = async () => (await teamMembers()).filter((p) => p.needsPassword).map((p) => p.id);
    expect(await shown()).toContain(mine.id);
    expect(await shown()).not.toContain(others.id);
    // Their own way back in.
    expect(await giveTemporary(admin, mine)).toMatchObject({ ok: true });
  });
});

it("accounts somebody was let into are named when that member loses access, until a reset settles it", async () => {
  const [replaced, settled, back] = [await person("Replaced"), await person("Settled"), await person("Back")];
  for (const p of [replaced, settled]) {
    const set = await giveTemporary(thief, p);
    if (!set.ok) throw new Error(set.error);
    expect(await replaceTemporaryPassword(await signedIn(p), fresh())).toEqual({ ok: true });
  }
  await remove(admin, back);
  await restore(thief, back);
  await resetPassword((await requestPasswordReset(settled.email, IP))!.token, fresh(), IP);
  // Made through an invite of theirs: also one accepted long ago is not named for ever.
  for (const [name, days] of [["Invited", 1], ["Veteran", 31]] as const) {
    const invited = await invite(thief, `${name}.${randomBytes(5).toString("hex")}@db-test.example`);
    if (!invited.ok || !(await acceptInvite(invited.token, name, fresh())).ok) throw new Error("invite");
    await db.update(invites).set({ acceptedAt: new Date(Date.now() - days * 86_400_000) }).where(eq(invites.tokenHash, hashInviteToken(invited.token)));
  }
  await remove(admin, thief);
  const [event] = await db.select({ detail: accountEvent.detail }).from(accountEvent).where(and(eq(accountEvent.targetUserId, thief.id), eq(accountEvent.type, "accounts_to_check")));
  expect(event).toEqual({ detail: "Back, Invited, Replaced" });
});

it("names the accounts let in through their mail server, and a reactivation by somebody else settles nothing", async () => {
  const [reset, kept, closed, before] = [await person("Reset"), await person("Kept"), await person("Closed"), await person("Before")];
  await save(admin, "smtp.team.example");
  await resetPassword((await requestPasswordReset(before.email, IP))!.token, fresh(), IP);
  await save(thief, "smtp.thief.example");
  await resetPassword((await requestPasswordReset(reset.email, IP))!.token, fresh(), IP);
  const invited = await invite(admin, `Joined.${randomBytes(5).toString("hex")}@db-test.example`);
  if (!invited.ok || !(await acceptInvite(invited.token, "Joined", fresh())).ok) throw new Error("invite");
  for (const p of [kept, closed]) {
    await remove(admin, p);
    await restore(thief, p);
    await remove(admin, p);
  }
  await restore(admin, kept);
  await remove(admin, thief);
  const notice = and(eq(accountEvent.targetUserId, thief.id), eq(accountEvent.type, "accounts_to_check"));
  expect(await db.select({ detail: accountEvent.detail }).from(accountEvent).where(notice)).toEqual([{ detail: "Closed, Joined, Kept, Reset" }]);
  // Rows made since do not push it off the page.
  await db.insert(accountEvent).values(Array.from({ length: 60 }, () => ({ type: "password_reset_requested" as const, actorId: admin.id, targetUserId: admin.id })));
  const events = await accountEvents();
  expect(events.filter((e) => e.type === "accounts_to_check" && e.targetEmail === thief.email)).toHaveLength(1);
  expect(new Set(events.map((e) => e.id)).size).toBe(events.length);
});

it("a team of one comes back by a reset, confirms the server, and links go out again", async () => {
  await save(admin, "smtp.team.example");
  await askForReset(admin.email);
  const since = new Date();
  admin.password = fresh();
  expect(await resetPassword(caught("smtp.team.example", admin.email)!, admin.password, IP)).toMatchObject({ ok: true });
  expect(await smtpConfigured()).toBe(false);
  expect(await confirm(admin)).toEqual({ ok: true });
  expect(await sendSystemMail({ to: victim.email, subject: "s", text: "t" })).toBeNull();
  expect(await db.$count(accountEvent, and(eq(accountEvent.type, "smtp_confirmed"), eq(accountEvent.actorId, admin.id), gte(accountEvent.createdAt, since)))).toBe(1);
});

it("a server that never finishes a message holds nobody up", async () => {
  await save(admin, "slow.example");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let result: unknown = "waiting";
    const sending = sendSystemMail({ to: "stuck@example.com", subject: "s", text: "t" }).then((r) => (result = r));
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      expect(result).toBe("timeout");
    });
    await sending;
  } finally {
    vi.useRealTimers();
  }
});
