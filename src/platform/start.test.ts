import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";
import { problems, testRunsAllowed } from "./start";

const good = { DATABASE_URL: "postgres://x", BETTER_AUTH_SECRET: randomBytes(32).toString("base64"), BETTER_AUTH_URL: "https://app.example.com", ENCRYPTION_KEYS: `k1:${randomBytes(32).toString("base64")}` };

it("accepts a complete environment, plain http on this machine only", () => {
  expect(problems(good, "web")).toEqual([]);
  expect(problems({ ...good, BETTER_AUTH_URL: "http://localhost:3004", INSECURE_MAIL_TEST_HOSTS: "greenmail" }, "web")).toEqual([]);
  expect(problems({ DATABASE_URL: "postgres://x" }, "worker")).toEqual([]);
});

it("names every missing variable", () => {
  expect(problems({}, "web").map((p) => p.split(" ")[0])).toEqual(["DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "ENCRYPTION_KEYS"]);
  expect(problems({}, "worker")).toEqual(["DATABASE_URL is not set"]);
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
])("refuses %s when it is wrong, without printing it", (name, value) => {
  const [problem, ...more] = problems({ ...good, [name]: value }, "web");
  expect(problem).toMatch(new RegExp(`^${name} `));
  expect(more).toEqual([]);
  if (name !== "INSECURE_MAIL_TEST_HOSTS") expect(problem).not.toContain(value);
});

it("allows the test run only when asked for and only on this machine", () => {
  const local = { DATABASE_URL: "postgres://x", ALLOW_TEST_RUNS: "1", BETTER_AUTH_URL: "http://localhost:3004" };
  expect(testRunsAllowed(local)).toBe(true);
  expect(problems(local, "worker")).toEqual([]);
  for (const env of [{ ...local, BETTER_AUTH_URL: "https://app.example.com" }, { ...local, BETTER_AUTH_URL: undefined }]) {
    expect(testRunsAllowed(env)).toBe(false);
    for (const kind of ["web", "worker"] as const) expect(problems(env, kind).join()).toContain("ALLOW_TEST_RUNS is for local tests only");
  }
  expect(testRunsAllowed({ ...local, ALLOW_TEST_RUNS: undefined })).toBe(false);
});
