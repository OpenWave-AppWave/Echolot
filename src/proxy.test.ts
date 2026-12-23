import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { contentSecurityPolicy, proxy } from "./proxy";

it("gives every page request its own nonce", () => {
  const policy = () => proxy(new NextRequest("http://localhost:3004/")).headers.get("content-security-policy");
  const first = policy();
  expect(first).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  expect(policy()).not.toBe(first);
});

it("allows eval in development only", () => {
  expect(contentSecurityPolicy("n", false)).not.toContain("unsafe-eval");
  expect(contentSecurityPolicy("n", true)).toContain("unsafe-eval");
});
