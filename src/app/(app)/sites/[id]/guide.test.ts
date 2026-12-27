import { expect, it, vi } from "vitest";
import { SiteGuide } from "./guide";

const web = vi.hoisted(() => ({ role: "member" }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { role: web.role } }) }));
vi.mock("@/platform/db/client", () => ({ db: {}, withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("@/platform/providers/google", () => ({ googleConnection: async () => ({ account: { name: null }, client: { from: null } }) }));
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: () => null }));
vi.mock("@/features/accounts", () => ({ ToolConnect: () => null }));
vi.mock("@/features/bing", () => ({}));
vi.mock("@/features/bot-logs", () => ({}));
vi.mock("@/features/google", () => ({}));
vi.mock("@/features/search", () => ({}));
vi.mock("@/features/sites", () => ({}));
vi.mock("@/features/guides", () => ({ GUIDES: ["openrouter", "dataforseo", "google_client"], INSTANCE_GUIDES: ["openrouter", "dataforseo", "google_client"], guideTitle: async () => "Invented", GuideBody: () => null }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));

const open = (guide: string) => SiteGuide({ id: null, search: { guide }, here: "/settings/tools" });

it("[U.14] a tutorial of the app opens for an admin, and for a member not at all", async () => {
  for (const guide of ["openrouter", "dataforseo", "google_client"]) expect(await open(guide), guide).toBeNull();
  web.role = "admin";
  expect(await open("openrouter")).toBeTruthy();
});
