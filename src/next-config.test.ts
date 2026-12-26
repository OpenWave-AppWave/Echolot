import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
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
  const target = (path: string) => {
    for (const { source, destination, permanent } of redirects) {
      const params = getPathMatch(source)(path);
      if (params) return { to: destination.replace(/:(\w+)/g, (_, name: string) => params[name]), permanent };
    }
  };
  expect(target("/sites/1/answers")).toEqual({ to: "/sites/1/ai/answers", permanent: false });
  expect(target("/sites/1/settings/facts")).toEqual({ to: "/sites/1/facts", permanent: false });
  for (const path of ["/sites/1/ai/answers", "/sites/1/facts", "/sites/1/settings"]) expect(target(path), path).toBeUndefined();
  // Next.js carries the query over by itself, unless the destination has a value of the same name.
  for (const { destination } of redirects) expect(destination).not.toContain("?");
});
