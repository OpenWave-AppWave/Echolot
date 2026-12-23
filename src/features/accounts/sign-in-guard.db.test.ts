import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { handleAuth } from "@/platform/auth/routes";
import { deviceCookie, knownDevice, newDevice } from "@/platform/auth/known-device";
import { db } from "@/platform/db/client";
import { account } from "@/platform/db/schema";
import { allow, used } from "@/platform/net/rate-limit";
import { fresh, giveTemporary, type Person, person, remove } from "./fixtures";
import { requestPasswordReset, resetPassword } from "./passwords";

let me: Person;
let admin: Person;
let visitor = 0;
/** An address no other test used. */
const somewhere = () => `198.18.${Math.floor(++visitor / 250)}.${visitor % 250}`;

async function signIn(given: { email?: string; password?: string; device?: string | null; ip?: string } = {}) {
  const response = await handleAuth(
    new Request(new URL("/api/auth/sign-in/email", process.env.BETTER_AUTH_URL), {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: new URL(process.env.BETTER_AUTH_URL!).origin, "x-forwarded-for": given.ip ?? somewhere(), ...(given.device && { cookie: `a=b; ${deviceCookie().name}=${given.device}` }) },
      body: JSON.stringify({ email: given.email ?? me.email, password: given.password ?? me.password }),
    }),
  );
  const cookie = response.headers.getSetCookie().find((c) => c.includes("known_device=")) ?? null;
  return { status: response.status, cookie, device: cookie?.split(";")[0].split("=")[1] ?? null, retryAfter: Number(response.headers.get("X-Retry-After")), body: response.ok ? null : await response.text() };
}
/** Strangers from everywhere have used up what an address has for browsers not known. */
const lockOut = () => Array.from({ length: 300 }, () => allow(`signin-fail:all:${me.email}`, 300, 900_000));

beforeAll(async () => void (admin = await person("admin")));
beforeEach(async () => void (me = await person("device", "member")));
afterEach(() => vi.unstubAllEnvs());
afterAll(() => db.$client.end());

it("a visitor is stopped after 10 failed guesses on one address, whatever its case, and the member elsewhere is not", async () => {
  const ip = somewhere();
  for (let i = 0; i < 10; i++) expect((await signIn({ ip, email: i % 2 ? me.email : me.email.toUpperCase(), password: "wrong-password-1" })).status).toBe(401);
  const blocked = await signIn({ ip });
  expect(blocked).toMatchObject({ status: 429, body: expect.stringContaining("Too many requests. Please try again later.") });
  expect(blocked.retryAfter).toBeGreaterThan(890);
  expect(blocked.retryAfter).toBeLessThanOrEqual(900);
  for (let i = 0; i < 12; i++) expect((await signIn({ ip: "203.0.113.9" })).status).toBe(200);
});

it("a stranger cannot lock out a browser that signed in before, and a new one waits", async () => {
  const { device } = await signIn();
  lockOut();
  expect((await signIn()).status).toBe(429);
  expect((await signIn({ device })).status).toBe(200);
});

it("a known browser has 10 tries of its own, then the usual limits, and leaves the strangers' count alone", async () => {
  const { device } = await signIn();
  const ip = somewhere();
  // At once: the count is taken before the password is looked at.
  const own = await Promise.all(Array.from({ length: 10 }, () => signIn({ device, ip, password: "wrong-password-1" })));
  expect(own.map((r) => r.status)).toEqual(Array(10).fill(401));
  expect(used(`signin-fail:all:${me.email}`)).toBe(0);
  for (let i = 0; i < 10; i++) expect((await signIn({ device, ip, password: "wrong-password-1" })).status).toBe(401);
  expect((await signIn({ device, ip })).status).toBe(429);
  expect(used(`signin-fail:all:${me.email}`)).toBe(10);
});

it("many wrong passwords at once from a browser not known get no more tries than one by one, and the right one costs none", async () => {
  const ip = somewhere();
  for (let i = 0; i < 3; i++) expect((await signIn({ ip })).status).toBe(200);
  expect(used(`signin-fail:all:${me.email}`)).toBe(0);
  const at = await Promise.all(Array.from({ length: 25 }, () => signIn({ ip, password: "wrong-password-1" })));
  expect(at.filter((r) => r.status === 401)).toHaveLength(10);
  expect(at.filter((r) => r.status === 429)).toHaveLength(15);
});

it("a database that is down uses up nobody's tries, from a new browser and from a known one", async () => {
  const { device } = await signIn();
  const ip = somewhere();
  const down = vi.spyOn(db, "insert").mockImplementation(() => {
    throw new Error("connection refused");
  });
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    for (const from of [null, device]) for (let i = 0; i < 12; i++) expect((await signIn({ ip, device: from })).status).toBe(500);
  } finally {
    down.mockRestore();
    quiet.mockRestore();
  }
  expect(used(`signin-fail:all:${me.email}`)).toBe(0);
  expect(used(`signin-device:${device?.split(".")[0]}`)).toBe(0);
  expect((await signIn({ ip })).status).toBe(200);
});

it("a cookie works only for its address, its password, its time and as it was made", async () => {
  const device = (await signIn()).device as string;
  const has = (value: string, email = me.email) => knownDevice(new Headers({ cookie: `${deviceCookie().name}=${value}` }), email);
  const [id, expires, print, signature] = device.split(".");
  expect(await has(device)).toBe(id);
  expect(await has(device, "somebody@else.example")).toBeNull();
  for (const forged of ["", "x", `${id}.${expires}.${print}`, `${id}.${Number(expires) + 1}.${print}.${signature}`, `other.${expires}.${print}.${signature}`, `${device}.x`]) expect(await has(forged), forged).toBeNull();
  vi.useFakeTimers({ now: Number(expires) + 1, toFake: ["Date"] });
  expect(await has(device)).toBeNull();
  vi.useRealTimers();
  const [{ hash }] = await db.select({ hash: account.password }).from(account).where(eq(account.userId, me.id));
  for (const part of (hash as string).split(":")) expect(device).not.toContain(part.slice(0, 16));
});

it.each([
  ["a reset", async () => {
    const link = await requestPasswordReset(me.email, "192.0.2.1");
    await resetPassword(link!.token, (me.password = fresh()), "192.0.2.1");
  }],
  ["a temporary password", async () => void (await giveTemporary(admin, me))],
])("%s ends older cookies, and a new one gets in through a lock-out", async (_name, change) => {
  const { device } = await signIn();
  await change();
  lockOut();
  expect((await signIn({ device })).status).toBe(429);
  expect((await signIn({ device: await newDevice(me.email) })).status).toBe(200);
});

it("answers a deactivated member, an address nobody has and a wrong password the same, and never touches the cookie", async () => {
  const { device } = await signIn();
  const wrong = await signIn({ device, password: "wrong-password-1" });
  await remove(admin, me);
  const gone = await signIn({ device });
  const nobody = await signIn({ device, email: `nobody.${me.email}` });
  const forged = await signIn({ device: "a.b.c.d", email: `nobody.${me.email}` });
  for (const answer of [wrong, gone, nobody, forged]) expect(answer).toEqual({ status: 401, cookie: null, device: null, retryAfter: 0, body: wrong.body });
  expect(await newDevice(me.email)).toBeNull();
});

it("an address made to look like another count does not reach it", async () => {
  const ip = somewhere();
  for (const email of [`${me.email}:${ip}`, `${ip}:${me.email}`, `one:${ip}:${me.email}`]) for (let i = 0; i < 11; i++) await signIn({ email, password: "wrong-password-1" });
  expect((await signIn({ ip })).status).toBe(200);
});

it("one IPv6 customer cannot use up an address by itself", async () => {
  for (let i = 0; i < 30; i++) expect((await signIn({ ip: `2001:db8:7:${i.toString(16)}::1`, password: "wrong-password-1" })).status).toBe(401);
  expect((await signIn({ ip: "2001:db8:7:ffff::1" })).status).toBe(429);
  expect((await signIn({ ip: "2001:db8:8::1" })).status).toBe(200);
});

it("follows the installation's scheme, like the session cookie", async () => {
  vi.stubEnv("BETTER_AUTH_URL", "http://echolot.internal");
  expect((await signIn()).cookie).toMatch(/^known_device=[\w.-]+; Max-Age=15552000; Path=\/; HttpOnly; SameSite=Lax$/);
  vi.stubEnv("BETTER_AUTH_URL", "https://echolot.example");
  const { name, options } = deviceCookie();
  expect([name, options.secure, options.path, "domain" in options]).toEqual(["__Host-known_device", true, "/", false]);
});
