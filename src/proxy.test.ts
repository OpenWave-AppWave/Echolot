import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, contentSecurityPolicy, proxy } from "./proxy";

const SESSION = { cookie: "better-auth.session_token=abc.def" };
const request = (path: string, headers: Record<string, string> = SESSION) => new NextRequest(`http://localhost:3004${path}`, { headers });

it("checks everything but static files, the sign-in API and the one for logs, which check for themselves", () => {
  const matches = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);
  for (const path of ["/_next/static/x.js", "/icon.svg", "/api/auth/sign-in/email", "/api/ingest/logs"]) expect(matches(path), path).toBe(false);
  for (const path of ["/", "/settings/team", "/api/health", "/api/authx", "/api/ingest", "/api/ingest/logs/x", "/api/ingest/logsx", "/icon.svg/x", "/iconxsvg"]) expect(matches(path), path).toBe(true);
});

describe("Content-Security-Policy", () => {
  it("gives every page request its own nonce, which Next.js and the layout receive", () => {
    const nonces = ["/", "/sign-in", "/settings"].map((path) => {
      const response = proxy(request(path));
      const policy = response.headers.get("content-security-policy") ?? "";
      const nonce = response.headers.get("x-middleware-request-x-nonce") ?? "";
      expect(nonce).toMatch(/^[A-Za-z0-9+/=]{20,}$/);
      expect(policy).toContain(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic';`);
      expect(response.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
      for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self'"]) expect(policy).toContain(d);
      return nonce;
    });
    expect(new Set(nonces).size).toBe(3);
  });

  it("allows eval in development only and upgrades requests only on https", () => {
    expect(contentSecurityPolicy("n", false)).not.toContain("unsafe-eval");
    expect(contentSecurityPolicy("n", true)).toContain("unsafe-eval");
    expect(contentSecurityPolicy("n", false, true)).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy("n", false, false)).not.toContain("upgrade-insecure-requests");
  });
});

it("refuses signed-out requests except the public pages, and tells the page where it is", () => {
  expect(proxy(request("/api/anything", {})).status).toBe(401);
  expect(proxy(request("/settings/team?a=1", {})).headers.get("location")).toBe("http://localhost:3004/sign-in?next=%2Fsettings%2Fteam%3Fa%3D1");
  expect(proxy(request("/", {})).headers.get("location")).toBe("http://localhost:3004/sign-in");
  for (const path of ["/sign-in", "/forgot-password", "/reset-password/abc", "/invite/abc", "/connect/abc", "/api/health", "/api/ingest/install.sh", "/api/google/callback"]) expect(proxy(request(path, {})).headers.get("location"), path).toBeNull();
  for (const path of ["/new-password", "/invite", "/invite/abc/x", "/connect", "/connect/abc/x", "/sign-in/x"]) expect(proxy(request(path, {})).status, path).toBe(307);
  expect(proxy(request("/settings?x=1", { ...SESSION, "x-pathname": "//evil.example" })).headers.get("x-middleware-request-x-pathname")).toBe("/settings?x=1");
});
