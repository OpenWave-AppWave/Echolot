import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { problems, testGoogleUrl, testModelUrl, testProviderUrl, testRunsAllowed } from "./start";

const good = { DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: randomBytes(32).toString("base64"), BETTER_AUTH_URL: "https://app.example.com", ENCRYPTION_KEYS: `k1:${randomBytes(32).toString("base64")}` };

it("accepts a complete environment, plain http on this machine only", () => {
  expect(problems(good, "web")).toEqual([]);
  expect(problems({ ...good, BETTER_AUTH_URL: "http://localhost:3004", INSECURE_MAIL_TEST_HOSTS: "greenmail" }, "web")).toEqual([]);
  expect(problems({ DATABASE_URL: good.DATABASE_URL, ENCRYPTION_KEYS: good.ENCRYPTION_KEYS }, "worker")).toEqual([]);
});

it("names every missing variable", () => {
  expect(problems({}, "web").map((p) => p.split(" ")[0]).sort()).toEqual(["BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "DATABASE_URL", "ENCRYPTION_KEYS"]);
  // The worker opens stored credentials of providers.
  expect(problems({}, "worker").map((p) => p.split(" ")[0])).toEqual(["DATABASE_URL", "ENCRYPTION_KEYS"]);
});

it.each([
  ["BETTER_AUTH_SECRET", "x".repeat(40)],
  ["BETTER_AUTH_SECRET", "short"],
  ["BETTER_AUTH_URL", "http://app.example.com"],
  ["BETTER_AUTH_URL", "https://app.example.com/path"],
  ["BETTER_AUTH_URL", "app.example.com"],
  ["ENCRYPTION_KEYS", "k1:abc"],
  ["BETTER_AUTH_SECRETS", "1:other"],
  ["BETTER_AUTH_TRUSTED_ORIGINS", "https://evil.example"],
  ["INSECURE_MAIL_TEST_HOSTS", "greenmail"],
  ["DATAFORSEO_LOGIN", "only-half-of-it"],
  ["DATAFORSEO_TEST_URL", "http://127.0.0.1:3009"],
  ["OPENROUTER_TEST_URL", "http://127.0.0.1:3009"],
  ["GOOGLE_TEST_URL", "http://127.0.0.1:3009"],
  ["BING_TEST_URL", "http://127.0.0.1:3009"],
  ["INDEXNOW_TEST_URL", "http://127.0.0.1:3009"],
  ["BOT_ADDRESSES_TEST_URL", "http://127.0.0.1:3009"],
  ["GOOGLE_OAUTH_CLIENT_ID", "only-half-of-it"],
])("refuses %s when it is wrong, without printing it", (name, value) => {
  const [problem, ...more] = problems({ ...good, [name]: value }, "web");
  expect(problem).toMatch(new RegExp(`^${name} `));
  expect(more).toEqual([]);
  if (name !== "INSECURE_MAIL_TEST_HOSTS") expect(problem).not.toContain(value);
});

it("allows the test run only when asked for and only on this machine", () => {
  const local = { DATABASE_URL: "postgres://x", ENCRYPTION_KEYS: good.ENCRYPTION_KEYS, ALLOW_TEST_RUNS: "1", BETTER_AUTH_URL: "http://localhost:3004" };
  expect(testRunsAllowed(local)).toBe(true);
  expect(problems(local, "worker")).toEqual([]);
  for (const env of [{ ...local, BETTER_AUTH_URL: "https://app.example.com" }, { ...local, BETTER_AUTH_URL: undefined }]) {
    expect(testRunsAllowed(env)).toBe(false);
    for (const kind of ["web", "worker"] as const) expect(problems(env, kind).join()).toContain("ALLOW_TEST_RUNS is for local tests only");
  }
  expect(testRunsAllowed({ ...local, ALLOW_TEST_RUNS: undefined })).toBe(false);
});

it.each([
  { name: "DATAFORSEO_TEST_URL", at: testProviderUrl, real: { DATAFORSEO_LOGIN: "jan@firma.example", DATAFORSEO_PASSWORD: "x" } },
  { name: "OPENROUTER_TEST_URL", at: testModelUrl, real: { OPENROUTER_API_KEY: "sk-or-real" } },
  { name: "GOOGLE_TEST_URL", at: testGoogleUrl, real: { GOOGLE_OAUTH_CLIENT_ID: "x", GOOGLE_OAUTH_CLIENT_SECRET: "real-secret" } },
])("sends calls to a fake provider only on this machine, and never with real credentials: $name", ({ name, at, real }) => {
  const local = { ...good, BETTER_AUTH_URL: "http://localhost:3004", [name]: "http://127.0.0.1:3009" };
  for (const kind of ["web", "worker"] as const) {
    expect(problems(local, kind)).toEqual([]);
    expect(problems({ ...local, [name]: "http://fake-providers:3009" }, kind)).toEqual([]);
    for (const wrong of [{ ...local, BETTER_AUTH_URL: "https://app.example.com" }, { ...local, BETTER_AUTH_URL: undefined }, { ...local, [name]: "https://elsewhere.example" }, { ...local, [name]: "http://192.0.2.10:3009" }, { ...local, ...real }]) {
      expect(() => at(wrong)).toThrow(name);
      expect(problems(wrong, kind).join()).toContain(name);
    }
  }
});
