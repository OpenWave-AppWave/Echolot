import { NextRequest } from "next/server";
import { afterAll, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { GET } from "./route";

vi.mock("@/platform/auth/session", () => ({ memberOrNull: async () => null, getSession: async () => null }));
afterAll(() => db.$client.end());

const back = async (state: string) => {
  const response = await GET(new NextRequest(`http://localhost:3004/api/google/callback?state=${state}&code=x`));
  return { to: response.headers.get("location"), cookies: response.headers.getSetCookie().map((one) => one.split("=")[0]) };
};

it("[K.3] whoever comes back with a connect link needs no session, a member does", async () => {
  expect(await back("link.abc")).toEqual({ to: "http://localhost:3004/connect/unknown", cookies: ["echolot_google_link"] });
  expect(await back(`${crypto.randomUUID()}.abc`)).toEqual({ to: "http://localhost:3004/sign-in", cookies: ["echolot_google"] });
});
