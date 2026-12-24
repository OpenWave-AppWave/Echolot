import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { FAKE_LOGIN, type Fake, startFake } from "@/test/dataforseo/server";
import { fetchPicture, send, TransportError } from "./http";

const fake: Fake = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
afterAll(() => fake.close());
beforeEach(() => fake.control({ reset: true }));

const PATH = "serp/google/organic/live/advanced";
const post = (options: Parameters<typeof send>[2] = {}) => send(FAKE_LOGIN, PATH, { method: "POST", body: [{ keyword: "a", tag: "t" }], ...options });
const failure = (work: Promise<unknown>) =>
  work.then(
    () => "answered",
    (error: TransportError) => `${error.code} ${error.sent}`,
  );

it("unpacks an answer and gives it packed for the store", async () => {
  const { json, bytes, packed } = await post();
  expect(json).toMatchObject({ status_code: 20000, tasks: [{ status_code: 20000 }] });
  expect(bytes).toBeGreaterThan(packed.length);
});

it("stops at the limit of what comes and of what it unpacks to", async () => {
  fake.control({ raw: { zerosMb: 8 } });
  expect(await failure(post({ limits: { received: 1024 * 1024, unpacked: 1024 * 1024 } }))).toBe("too_large true");
  fake.control({});
  expect(await failure(post({ limits: { received: 10, unpacked: 1024 * 1024 } }))).toBe("too_large true");
});

it("knows whether the request left: a broken connection or silence after it does not mean that it was not taken", async () => {
  fake.control({ breaks: "after" });
  expect(await failure(post())).toBe("no_answer true");
  fake.control({ breaks: "silent" });
  expect(await failure(post({ timeoutMs: 200 }))).toBe("no_answer true");
  vi.stubEnv("DATAFORSEO_TEST_URL", "http://127.0.0.1:9");
  expect(await failure(post())).toBe("not_sent false");
  vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
});

it("follows no redirect, so nothing is paid or signed twice", async () => {
  fake.control({ redirect: `${fake.url}/v3/${PATH}` });
  expect(await post()).toMatchObject({ httpStatus: 307, json: null });
  expect(fake.log).toHaveLength(1);
});

it("[K.1] an error names neither the login nor what was sent or answered", async () => {
  fake.control({ breaks: "after" });
  const error = await post().catch((e: unknown) => e as Error);
  const all = JSON.stringify(error, Object.getOwnPropertyNames(error as object)) + String((error as Error).cause);
  for (const secret of [FAKE_LOGIN.password, FAKE_LOGIN.login, "Basic", "keyword"]) expect(all).not.toContain(secret);
});

it("a picture is taken only from the provider's own address, without the password, and only when it is one", async () => {
  // The fake answers with 400 when a password comes along.
  expect((await fetchPicture("https://api.dataforseo.com/cdn/screenshot/invented-picture")).type).toBe("image/png");
  for (const address of ["https://example.com/cdn/screenshot/a", "http://api.dataforseo.com/cdn/screenshot/a", "https://api.dataforseo.com/cdn/screenshot/../../v3/appendix/user_data", "https://api.dataforseo.com@example.com/cdn/screenshot/a"])
    expect(await fetchPicture(address).catch(({ code }: { code: string }) => code), address).toBe("not_understood");
});
