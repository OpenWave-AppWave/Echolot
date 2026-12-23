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
