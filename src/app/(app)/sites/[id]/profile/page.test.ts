import { expect, it, vi } from "vitest";
import NewSitePage from "../../../(instance)/sites/new/page";
import ConnectDataPage from "../connect/page";

const id = "0b0e9c1e-3f0b-4a52-9a0e-6d1f7a1c2b3d";
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { role: "member" } }) }));
vi.mock("@/platform/db/client", () => ({ db: {}, withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("@/platform/runs/flow-data", () => ({ siteFlows: async () => [{ site: { confirmedAt: null } }] }));
vi.mock("@/features/sites", () => ({ SetUp: () => null }));
vi.mock("@/features/google", () => ({}));
vi.mock("@/features/bing", () => ({}));
vi.mock("@/features/bot-logs", () => ({}));
vi.mock("../header", () => ({ titled: () => null }));
vi.mock("../next", () => ({}));
vi.mock("../guide", () => ({}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`to ${to}`); }, notFound: () => { throw new Error("not found"); } }));

const start = (site?: string | string[]) => NewSitePage({ searchParams: Promise.resolve({ site }) });

it("the old address of the profile step leads to the page of the site, and stays inside the sites", async () => {
  await expect(start(id)).rejects.toThrow(new Error(`to /sites/${id}/profile`));
  await expect(start([id, "two"])).rejects.toThrow(new Error(`to /sites/${id}/profile`));
  await expect(start("../../x")).rejects.toThrow(new Error("to /sites/..%2F..%2Fx/profile"));
  await expect(start()).resolves.toBeTruthy();
});

it("the connections of a site whose profile waits lead to the profile", async () => {
  await expect(ConnectDataPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })).rejects.toThrow(new Error(`to /sites/${id}/profile`));
});
