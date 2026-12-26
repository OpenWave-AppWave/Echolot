import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { matchHas } from "next/dist/shared/lib/router/utils/prepare-destination";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

const rules = await nextConfig.headers!();
const headersFor = (path: string) =>
  Object.fromEntries(rules.filter((rule) => getPathMatch(rule.source)(path) !== false).flatMap((rule) => rule.headers.map((h) => [h.key, h.value])));

describe("next.config headers", () => {
  it("sandboxes every API answer and keeps the base headers on it", () => {
    const api = headersFor("/api/health");
    expect(api["Content-Security-Policy"]).toBe("default-src 'none'; frame-ancestors 'none'; sandbox");
    expect(api["X-Frame-Options"]).toBe("DENY");
  });

  it("leaves the policy of pages to the proxy", () => {
    expect(headersFor("/")["Content-Security-Policy"]).toBeUndefined();
  });
});

it("an old address of a moved page leads to the new one for now, not for good", async () => {
  const redirects = await nextConfig.redirects!();
  const target = (path: string, query = {}) => {
    for (const { source, has, destination, permanent } of redirects) {
      const params = getPathMatch(source)(path);
      if (params && matchHas({ headers: {} } as Parameters<typeof matchHas>[0], query, has)) return { to: destination.replace(/:(\w+)/g, (_, name: string) => params[name]), permanent };
    }
  };
  expect(target("/sites/1/answers")).toEqual({ to: "/sites/1/ai/answers", permanent: false });
  expect(target("/sites/1/settings/facts")).toEqual({ to: "/sites/1/facts", permanent: false });
  expect(target("/sites/1/ai/names")).toEqual({ to: "/sites/1/ai/said", permanent: false });
  // One figure moved with its list; the others and the bare address stay.
  expect(target("/sites/1/ai", { figure: "domain_answers" })).toEqual({ to: "/sites/1/ai/cited", permanent: false });
  expect(target("/sites/1/ai", { figure: "own_cited" })).toBeUndefined();
  for (const path of ["/sites/1/ai", "/sites/1/ai/said", "/sites/1/ai/cited", "/sites/1/ai/answers", "/sites/1/facts", "/sites/1/settings"]) expect(target(path), path).toBeUndefined();
  // Next.js carries the query over by itself, unless the destination has a value of the same name.
  for (const { destination } of redirects) expect(destination).not.toContain("?");
});
