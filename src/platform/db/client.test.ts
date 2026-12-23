import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";
import { isDatabaseError, withoutQueryValues } from "./client";

describe("withoutQueryValues", () => {
  it("drops bound values from query errors and keeps the Postgres code", async () => {
    const failed = new DrizzleQueryError("insert into invite values ($1)", ["ola@example.com"], Object.assign(new Error("boom"), { code: "22021" }));
    const error = await withoutQueryValues(Promise.reject(failed)).catch((e: unknown) => e as Error);
    expect(error.message).toBe("database query failed (22021)");
    expect(JSON.stringify(error, Object.getOwnPropertyNames(error))).not.toContain("ola@example.com");
  });

  it("passes other errors and results through", async () => {
    const other = new Error("NEXT_REDIRECT");
    await expect(withoutQueryValues(Promise.reject(other))).rejects.toBe(other);
    await expect(withoutQueryValues(Promise.resolve(1))).resolves.toBe(1);
  });
});

it("tells a failure of the database from one of the code", async () => {
  const query = new DrizzleQueryError("select 1", [], new Error("boom"));
  const plain = await withoutQueryValues(Promise.reject(query)).catch((e: unknown) => e);
  const refused = Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
  for (const error of [query, plain, refused, new Error("timeout exceeded when trying to connect"), new Error("Connection terminated unexpectedly")]) expect(isDatabaseError(error)).toBe(true);
  const wrong = new DrizzleQueryError("select 1", [], Object.assign(new Error("boom"), { code: "22021" }));
  expect(isDatabaseError(await withoutQueryValues(Promise.reject(wrong)).catch((e: unknown) => e))).toBe(false);
  for (const error of [wrong, new Error("boom"), new TypeError("fetch failed", { cause: refused }), "text", null]) expect(isDatabaseError(error)).toBe(false);
});
