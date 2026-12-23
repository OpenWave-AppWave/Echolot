import { afterAll, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { authRoute, handleAuth } from "./routes";

const base = `${process.env.BETTER_AUTH_URL}/api/auth`;
const post = (path: string, body: string, type = "application/json") => handleAuth(new Request(base + path, { method: "POST", body, headers: { "content-type": type, origin: process.env.BETTER_AUTH_URL! } }));
afterAll(() => db.$client.end());

it.each([
  ["POST", "/sign-up/email"], ["POST", "/sign-in/email/"], ["POST", "/sign-in//email"], ["POST", "/sign-in/%65mail"], ["POST", "/x/%2e%2e/sign-up/email"], ["GET", "/sign-in/email"], ["POST", "/sign-in/social"],
  ["POST", "/change-password"], ["POST", "/change-email"], ["POST", "/update-user"], ["POST", "/delete-user"], ["POST", "/request-password-reset"], ["GET", "/reset-password/abc"], ["GET", "/list-sessions"], ["POST", "/revoke-session"], ["GET", "/callback/x"], ["GET", "/ok"], ["GET", "/error"],
])("%s %s is not there", async (method, path) => {
  const response = await handleAuth(new Request(base + path, { method, body: method === "POST" ? "{}" : undefined, headers: { "content-type": "application/json" } }));
  expect(response.status).toBe(404);
});

it("takes JSON only, and not of any size", async () => {
  const sent = { email: "a@example.com", password: "wrong-password-1" };
  expect((await post("/sign-in/email", new URLSearchParams(sent).toString(), "application/x-www-form-urlencoded")).status).toBe(415);
  expect((await post("/sign-in/email", JSON.stringify({ ...sent, more: "x".repeat(70_000) }))).status).toBe(413);
  expect((await post("/sign-in/email", JSON.stringify(sent))).status).toBe(401);
});

it("logs an unexpected error without its values", async () => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...parts) => void lines.push(parts.map(String).join(" ")));
  const failing = authRoute(async () => Promise.reject(new Error("Failed query: x\nparams: a@example.com")));
  expect((await failing(new Request(`${base}/get-session`))).status).toBe(500);
  // Also through the library itself: the broken query is one it runs.
  const down = vi.spyOn(db, "select").mockImplementation(() => {
    throw new Error("params: a@example.com");
  });
  expect((await post("/sign-in/email", JSON.stringify({ email: "a@example.com", password: "wrong-password-1" }))).status).toBe(500);
  down.mockRestore();
  spy.mockRestore();
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.join()).not.toContain("a@example.com");
});
