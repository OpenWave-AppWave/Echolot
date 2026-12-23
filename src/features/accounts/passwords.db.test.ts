import { verifyPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { currentPasswordHash, provePassword } from "@/platform/auth/access";
import { confirmSignIn } from "@/platform/auth/sign-in";
import { hashInviteToken } from "@/platform/auth/tokens";
import { db } from "@/platform/db/client";
import { accountEvent, passwordReset, session, user } from "@/platform/db/schema";
import { address, fresh, giveTemporary, invite, must, type Person, person, remove, restore, signedIn } from "./fixtures";
import { acceptInvite } from "./invites";
import { changeOwnPassword, findOpenReset, replaceTemporaryPassword, requestPasswordReset, resetPassword } from "./passwords";

const IP = "192.0.2.1";
const ask = (p: { email: string }) => requestPasswordReset(p.email, IP);
const use = (token: string, password = fresh()) => resetPassword(token, password, IP);
const eventsBy = (p: Person) => db.select({ type: accountEvent.type, detail: accountEvent.detail }).from(accountEvent).where(eq(accountEvent.actorId, p.id));
const invalid = { ok: false, error: "reset_invalid" };

afterAll(() => db.$client.end());

describe("a reset link", () => {
  it("is made for an active member only; a new one ends the last", async () => {
    const [admin, off, me] = [await person("admin"), await person("off"), await person("me")];
    expect(await ask({ email: address("nobody") })).toBeNull();
    must(await remove(admin, off));
    expect(await ask(off)).toBeNull();
    const first = await requestPasswordReset(` ${me.email.toUpperCase()} `, IP);
    const second = await ask(me);
    expect(first?.email).toBe(me.email);
    expect(await findOpenReset(first!.token)).toBeNull();
    expect(await findOpenReset(second!.token)).toEqual({ email: me.email });
    expect(await db.select().from(passwordReset).where(eq(passwordReset.userId, me.id))).toHaveLength(1);
  });

  it("sets the password once, ends every session and is written down", async () => {
    const me = await person("me");
    await db.update(user).set({ mustChangePassword: true }).where(eq(user.id, me.id));
    await signedIn(me);
    const [link, next] = [await ask(me), fresh()];
    expect(await use(link!.token, next)).toEqual({ ok: true, email: me.email });
    expect(await verifyPassword({ hash: (await currentPasswordHash(me.id))!, password: next })).toBe(true);
    expect(await db.$count(session, eq(session.userId, me.id))).toBe(0);
    expect(await db.$count(user, and(eq(user.id, me.id), eq(user.mustChangePassword, false)))).toBe(1);
    expect(await eventsBy(me)).toEqual([{ type: "password_reset", detail: IP }]);
    expect(await use(link!.token)).toEqual(invalid);
  });

  it("ends with its hour, with the access and with any other password change", async () => {
    const [admin, me, off, changed] = [await person("admin"), await person("me"), await person("off"), await person("changed")];
    const old = await ask(me);
    await db.update(passwordReset).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(passwordReset.tokenHash, hashInviteToken(old!.token)));
    expect(await findOpenReset(old!.token)).toBeNull();
    expect(await use(old!.token)).toEqual(invalid);

    const link = await ask(off);
    const before = await currentPasswordHash(off.id);
    must(await remove(admin, off));
    expect(await findOpenReset(link!.token)).toBeNull();
    expect(await use(link!.token)).toEqual(invalid);
    // Not after the access is given back either.
    must(await restore(admin, off));
    expect(await use(link!.token)).toEqual(invalid);
    expect(await currentPasswordHash(off.id)).toBe(before);

    const stale = await ask(changed);
    must(await giveTemporary(admin, changed));
    expect(await findOpenReset(stale!.token)).toBeNull();
  });
});

describe("own password", () => {
  it("is changed with the current one; every session and open invite ends", async () => {
    const me = await person("me");
    const invited = must(await invite(me, address("late")));
    const [here] = [await signedIn(me), await signedIn(me)];
    expect(await changeOwnPassword(here, me.password, fresh())).toEqual({ ok: true });
    expect(await db.$count(session, eq(session.userId, me.id))).toBe(0);
    expect(await acceptInvite(invited.token, "Late", fresh())).toEqual({ ok: false, error: "invite_invalid" });
    expect((await eventsBy(me)).map((e) => e.type)).toEqual(expect.arrayContaining(["password_changed", "invite_revoked"]));
  });

  it("cannot be guessed; the right one costs no try", async () => {
    const me = await person("me");
    const [own, other] = [await signedIn(me), await signedIn(me)];
    const wrong = { ok: false, error: "wrong_password" };
    const limited = { ok: false, error: "rate_limited" };
    for (let i = 0; i < 8; i++) expect(await provePassword(own, me.password)).toMatchObject({ ok: true });
    for (let i = 0; i < 5; i++) expect(await provePassword(own, "wrong-password-1")).toEqual(wrong);
    expect(await provePassword(own, me.password)).toEqual(limited);
    // Those of one session (a stolen one) leave the member's others their own; all of them together end at 20.
    expect(await provePassword(other, me.password)).toMatchObject({ ok: true });
    // An empty field is no guess, and one session refused again and again takes none of the member's tries.
    expect(await provePassword(other, "")).toEqual(wrong);
    for (let i = 0; i < 30; i++) await provePassword(own, "wrong-password-1");
    expect(await provePassword(other, me.password)).toMatchObject({ ok: true });
    for (let i = 0; i < 15; i++) await provePassword({ id: me.id, sessionId: `s${i}` }, "wrong-password-1");
    expect(await provePassword({ id: me.id, sessionId: "last" }, me.password)).toEqual(limited);
  });
});

describe("a temporary password", () => {
  it("must be replaced by another one", async () => {
    const [admin, me] = [await person("admin"), await person("me", "member")];
    must(await giveTemporary(admin, me));
    expect(await replaceTemporaryPassword(await signedIn(me), me.password)).toEqual({ ok: false, error: "same_as_temporary" });
    expect(await replaceTemporaryPassword(await signedIn(me), fresh())).toEqual({ ok: true });
    expect(await eventsBy(me)).toEqual([{ type: "password_changed", detail: "temporary_replaced" }]);
  });

  it("works for 72 hours: to sign in and to choose a new one", async () => {
    const [admin, me] = [await person("admin"), await person("me", "member")];
    must(await giveTemporary(admin, me));
    const at = async (hours: number) => {
      const [signingIn, choosing] = [await signedIn(me), await signedIn(me)];
      vi.useFakeTimers({ now: Date.now() + hours * 3_600_000, toFake: ["Date"] });
      await db.update(session).set({ expiresAt: new Date(Date.now() + 3_600_000) }).where(eq(session.userId, me.id));
      try {
        return [await confirmSignIn({ id: signingIn.sessionId, userId: me.id }, me.password, "pl"), await replaceTemporaryPassword(choosing, fresh())];
      } finally {
        vi.useRealTimers();
      }
    };
    expect(await at(73)).toEqual([false, { ok: false, error: "temporary_expired" }]);
    expect(await at(71)).toEqual([true, { ok: true }]);
  });
});

it("a sign-in fills the language only while the account has none", async () => {
  const me = await person("me");
  const locale = async () => (await db.select({ locale: user.locale }).from(user).where(eq(user.id, me.id)))[0].locale;
  const signIn = async (as: "pl" | "en") => expect(await confirmSignIn({ id: "", userId: me.id }, me.password, as)).toBe(true);
  expect(await locale()).toBeNull();
  await signIn("pl");
  expect(await locale()).toBe("pl");
  await signIn("en");
  expect(await locale()).toBe("pl");
});
