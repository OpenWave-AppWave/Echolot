import { connect } from "node:net";
import { createMember, expect, signIn, test } from "./fixtures";

const PAGES = ["/", "/sites", "/settings", "/settings/team", "/settings/instance", "/new-password"];

test("@critical every page and action needs a session, and a forged cookie is none", async ({ request, baseURL }) => {
  for (const path of PAGES) {
    for (const headers of [{} as Record<string, string>, { cookie: "better-auth.session_token=forged.value" }]) {
      const response = await request.get(path, { headers, maxRedirects: 0 });
      expect(response.status(), path).toBe(307);
      expect(response.headers().location.replace(baseURL!, ""), path).toMatch(/^\/sign-in/);
    }
    expect((await request.post(path, { headers: { "Next-Action": "0".repeat(42) }, data: "[]", maxRedirects: 0 })).status(), path).toBe(307);
  }
});

test("public pages stay reachable, and what the app does not use is not served", async ({ request }) => {
  for (const path of ["/sign-in", "/forgot-password", "/invite/not-a-real-token", "/reset-password/not-a-real-token", "/api/health"]) expect((await request.get(path, { maxRedirects: 0 })).status(), path).toBe(200);
  for (const path of ["/api/auth/sign-up/email", "/api/auth/change-password", "/api/auth/update-user", "/api/auth/request-password-reset"]) expect((await request.post(path, { data: {} })).status(), path).toBe(404);
  expect((await request.get("/_next/image?url=%2Ficon.svg&w=256&q=75")).status()).toBe(404);
});

test("a connection upgrade is answered at once", async ({ baseURL }) => {
  const { hostname, port } = new URL(baseURL!);
  const socket = connect(Number(port), hostname, () => socket.write("GET / HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"));
  let answer = "";
  await new Promise((done) => socket.on("data", (d) => (answer += d)).on("error", done).on("close", done));
  expect(answer).toMatch(/^HTTP\/1\.1 400 /);
});

test("a member is told that pages for admins do not exist for them", async ({ page }) => {
  await signIn(page, createMember("plain", "member"));
  await page.goto("/settings");
  await expect(page.getByRole("link", { name: "Instance" })).toHaveCount(0);
  await page.goto("/settings/instance");
  await expect(page).toHaveURL(/\/settings$/);
  await page.goto("/settings/team");
  await expect(page.getByRole("cell", { name: /Plain/ }).first()).toBeVisible();
  for (const name of ["Invite someone", "Open invites", "History"]) await expect(page.getByRole("heading", { name })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Actions for/ })).toHaveCount(0);
});

test("pages load without policy violations and cannot be framed", async ({ page, request }) => {
  const headers = (await request.get("/sign-in")).headers();
  expect(headers["content-security-policy"]).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/);
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-powered-by"]).toBeUndefined();
  const violations: string[] = [];
  page.on("console", (message) => message.text().includes("Content Security Policy") && violations.push(message.text()));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (e) => console.error(`Content Security Policy: ${e.violatedDirective}`)));
  await signIn(page, createMember("csp"));
  for (const path of ["/", "/sites", "/settings", "/settings/team", "/settings/instance"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  }
  expect(violations).toEqual([]);
});
