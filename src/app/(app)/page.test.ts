import { beforeEach, expect, it, vi } from "vitest";
import HomePage from "./page";

const state = vi.hoisted(() => ({ role: "member", toolsWait: false, sites: [] as { id: string; name: string }[] }));
// Neither the list nor the tools of a developer's own database are touched.
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { role: state.role } }) }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("@/features/accounts", () => ({ toolsWait: async () => state.toolsWait }));
vi.mock("@/features/sites", () => ({ siteNames: async () => state.sites }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`to ${to}`); } }));

const sites = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `id-${i}`, name: `firma-${i}.example.com` }));
beforeEach(() => void Object.assign(state, { role: "member", toolsWait: false, sites: [] }));

it.each([[0, "/sites"], [1, "/sites/id-0"], [2, "/sites"], [40, "/sites"]])("with %i sites the start leads to %s", async (count, to) => {
  state.sites = sites(count);
  await expect(HomePage()).rejects.toThrow(new Error(`to ${to}`));
});

it("an admin whose tools wait connects them first, a member does not", async () => {
  Object.assign(state, { toolsWait: true, sites: sites(1) });
  await expect(HomePage()).rejects.toThrow(new Error("to /sites/id-0"));
  state.role = "admin";
  await expect(HomePage()).rejects.toThrow(new Error("to /connect"));
});
