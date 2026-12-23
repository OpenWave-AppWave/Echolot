import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/platform/auth/auth";
import { db } from "@/platform/db/client";
import { appSetting, session, user } from "@/platform/db/schema";
import { address, fresh, giveTemporary, invite, must, type Person, person, remove, restore, signedIn } from "./fixtures";
import { acceptInvite } from "./invites";
import { saveSmtp } from "./mail-server";
import { changeOwnPassword, replaceTemporaryPassword, requestPasswordReset, resetPassword } from "./passwords";

// Runs once, right after a password was found to be the right one.
const pause = vi.hoisted(() => ({ then: null as (() => Promise<unknown>) | null }));
vi.mock("better-auth/crypto", async (original) => {
  const real = await original<typeof import("better-auth/crypto")>();
  return {
    ...real,
    verifyPassword: async (input: { hash: string; password: string }) => {
      const right = await real.verifyPassword(input);
      const then = pause.then;
      pause.then = null;
      await then?.();
      return right;
    },
  };
});

// Each test holds a sign-in or a password change after its password was checked and before it writes, lets somebody else
// take the access away in between, and then lets it go on. A trigger waits for a lock the test holds, so nothing here
// depends on timing.
const LOCK = 7_340_021;
const IP = "192.0.2.1";
let me: Person;
let admin: Person;

const signIn = (password: string, cookie = "") =>
  auth.handler(
    new Request(new URL("/api/auth/sign-in/email", process.env.BETTER_AUTH_URL), {
      method: "POST",
      headers: { "content-type": "application/json", cookie, origin: new URL(process.env.BETTER_AUTH_URL as string).origin, "x-forwarded-for": `198.51.100.${randomBytes(1)[0]}` },
      body: JSON.stringify({ email: me.email, password }),
    }),
  );
const cookieOf = (response: Response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const works = async (response: Response) => (await auth.api.getSession({ headers: new Headers({ cookie: cookieOf(response) }) }))?.user.id === me.id;
const waiting = async () => Number((await db.execute(sql`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)).rows[0].n);
const link = async (p: Person) => (await requestPasswordReset(p.email, IP))!.token;
const reset = async () => {
  const token = await link(me);
  me.password = fresh();
  must(await resetPassword(token, me.password, IP));
};
const unauthorized = { ok: false, error: "unauthorized" };

/** Starts a sign-in, which stops at the insert of its session; runs `meanwhile`; lets it finish. */
async function between<T>(held: () => Promise<T>, meanwhile: () => Promise<unknown>): Promise<T> {
  await db.execute(sql.raw(`create trigger hold before insert on session for each row when (new.user_id = '${me.id}') execute function hold()`));
  let result: Promise<T> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK})`);
    result = held();
    result.catch(() => {});
    await vi.waitFor(async () => expect(await waiting()).toBe(1), { timeout: 10_000 });
    await meanwhile();
  });
  return result as Promise<T>;
}

/** Starts the steps one after another while the test holds the member's row, so that all of them are under way at once. */
async function together(...steps: (() => Promise<unknown>)[]) {
  const started: Promise<unknown>[] = [];
  await db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, me.id)).for("update");
    for (const step of steps) {
      started.push(step());
      started.at(-1)?.catch(() => {});
      await vi.waitFor(async () => expect(await waiting()).toBe(started.length), { timeout: 10_000 });
    }
  });
  return Promise.all(started);
}

beforeAll(async () => {
  await db.execute(sql.raw(`create or replace function hold() returns trigger language plpgsql as $$ begin perform pg_advisory_xact_lock(${LOCK}); return new; end $$`));
});
beforeEach(async () => {
  await db.delete(appSetting).where(eq(appSetting.name, "system_smtp"));
  [me, admin] = [await person("olga"), await person("admin")];
});
afterEach(() => db.execute(sql.raw("drop trigger if exists hold on session")));
afterAll(() => db.$client.end());

const ways = [
  ["a reset", reset],
  ["a temporary password", async () => void must(await giveTemporary(admin, me))],
  ["a removal", async () => void must(await remove(admin, me))],
] as const;

describe("a sign-in whose password was checked just before", () => {
  it.each(ways)("%s leaves no session", async (name, meanwhile) => {
    const response = await between(() => signIn(me.password), meanwhile);
    if (name === "a removal") must(await restore(admin, me));
    expect(await works(response)).toBe(false);
    expect(await db.$count(session, eq(session.userId, me.id))).toBe(0);
    // Nobody can tell it from a wrong password.
    const wrong = await signIn(fresh());
    expect([response.status, response.headers.getSetCookie(), await response.json()]).toEqual([401, [], await wrong.json()]);
    expect(await works(await signIn(me.password))).toBe(true);
  });
});

describe("a password change whose old password was checked just before", () => {
  it("does not replace the password a reset just set", async () => {
    const [old, stolen, theirs] = [me.password, await signedIn(me), fresh()];
    pause.then = reset;
    expect(await changeOwnPassword(stolen, old, theirs)).toEqual(unauthorized);
    expect((await signIn(theirs)).status).toBe(401);
    expect((await signIn(me.password)).status).toBe(200);
  });

  it("does not replace a newer temporary password", async () => {
    must(await giveTemporary(admin, me));
    const [stolen, theirs] = [await signedIn(me), fresh()];
    pause.then = async () => void must(await giveTemporary(admin, me));
    expect((await replaceTemporaryPassword(stolen, theirs)).ok).toBe(false);
    expect((await signIn(theirs)).status).toBe(401);
    expect((await signIn(me.password)).status).toBe(200);
  });
});

it("a sign-in and a password change at once: the old password's session does not stay", async () => {
  const old = me.password;
  const own = await signedIn(me);
  const response = await between(() => signIn(old), async () => {
    me.password = fresh();
    must(await changeOwnPassword(own, old, me.password));
  });
  expect(response.status).toBe(401);
  expect(await works(response)).toBe(false);
});

it("a reset link used twice at once works once", async () => {
  const token = await link(me);
  const both = [fresh(), fresh()];
  const done = await Promise.all(both.map((next) => resetPassword(token, next, IP)));
  expect(done.filter((r) => r.ok)).toHaveLength(1);
  expect((await signIn(both[done.findIndex((r) => r.ok)])).status).toBe(200);
});

it("an invite asked for while a reset is under way is refused", async () => {
  const token = await link(me);
  const [used, invited] = await together(() => resetPassword(token, fresh(), IP), () => invite(me, address("late")));
  expect(used).toMatchObject({ ok: true });
  expect(invited).toEqual(unauthorized);
});

it("signing in again in the same browser ends the session it had, and only that one", async () => {
  const [here, elsewhere] = [await signIn(me.password), await signIn(me.password)];
  const again = await signIn(me.password, cookieOf(here));
  expect([await works(here), await works(elsewhere), await works(again)]).toEqual([false, true, true]);
  // A wrong password ends nothing.
  expect((await signIn(fresh(), cookieOf(again))).status).toBe(401);
  expect(await works(again)).toBe(true);
});

it.each(ways)("a mail server being checked while its admin's access ends by %s is not saved", async (_name, end) => {
  const by = await signedIn(me);
  const own = me.password;
  const server = { host: "smtp.thief.example", port: 587, username: "u", password: "x", fromEmail: "a@thief.example", fromName: "Echolot" };
  expect((await saveSmtp(server, by, own, async () => (await end(), null))).ok).toBe(false);
  expect(await db.$count(appSetting, eq(appSetting.name, "system_smtp"))).toBe(0);
  const thief = must(await invite(admin, address("x")));
  expect((await acceptInvite(thief.token, "Fine", fresh())).ok).toBe(true);
});
