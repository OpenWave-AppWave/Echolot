import { beforeEach, expect, it, vi } from "vitest";
import { doneOf, guideFor } from "./state";

// No database: what is asked of a provider and what a task is sent to.
const tool = vi.hoisted(() => ({
  key: "invented-key" as string | null,
  reading: { id: "invented/model" } as object | null,
  answer: { ok: true, left: 5 } as object,
  allowed: true,
}));
vi.mock("@/platform/db/client", () => ({ db: {} }));
vi.mock("@/platform/net/rate-limit", () => ({ allow: () => tool.allowed }));
vi.mock("@/platform/providers/google", () => ({}));
vi.mock("@/platform/providers/openrouter", () => ({ current: async () => ({ key: tool.key, reading: tool.reading, writing: null }), checkKey: async () => tool.answer }));
vi.mock("@/platform/providers/dataforseo", () => ({ currentLogin: async () => ({ login: "a", password: "b" }), checkLogin: async () => tool.answer }));

const of = (guide: "openrouter" | "dataforseo") => doneOf(guide, null, { listingFound: false });
beforeEach(() => Object.assign(tool, { key: "invented-key", reading: { id: "invented/model" }, answer: { ok: true, left: 5 }, allowed: true }));

it("[U.14] OpenRouter is done with a key that has a limit and a model to read with", async () => {
  expect(await of("openrouter")).toEqual({ done: true });
  tool.reading = null;
  expect(await of("openrouter")).toEqual({ done: false });
  Object.assign(tool, { reading: {}, answer: { ok: true, left: null } });
  expect(await of("openrouter")).toEqual({ done: false });
});

it("[U.14] only a refusal reads as stopped working; anything else was not checked", async () => {
  for (const code of ["no_answer", "too_many", "provider_error", "not_understood"]) {
    tool.answer = { ok: false, code };
    expect(await of("openrouter"), code).toEqual({ done: false, why: "unchecked" });
  }
  tool.answer = { ok: false, code: "key_refused" };
  expect(await of("openrouter")).toEqual({ done: false, why: "broken" });
  tool.answer = { ok: false, code: "no_answer", meaning: "passing" };
  expect(await of("dataforseo")).toEqual({ done: false, why: "unchecked" });
  tool.answer = { ok: false, code: "credentials_refused", meaning: "stopped" };
  expect(await of("dataforseo")).toEqual({ done: false, why: "broken" });
  tool.allowed = false;
  expect(await of("openrouter")).toEqual({ done: false, why: "unchecked" });
});

it("[U.15] a task links only to a tutorial that does it", () => {
  const listing = (...missing: string[]) => guideFor([{ code: "listing_fields", details: { missing } }], null);
  expect(listing("website")).toBe("google_listing");
  expect([listing("hours"), listing("website", "hours"), listing()]).toEqual([null, null, null]);
  for (const code of ["robots_blocks_bot", "bing_page_refused", "listing_twice", "listing_missing", "absent_listings", "noindex"]) expect(guideFor([{ code }], null), code).toBeNull();
  expect(guideFor([{ code: "bot_refused" }], null)).toBe("cloudflare");
  expect(guideFor([{ code: "noindex" }, { code: "bing_page_unknown" }], null)).toBe("indexnow");
  // As a task it says that real bots are refused.
  expect(guideFor([{ code: "real_bot_access" }], "wordpress")).toBe("cloudflare");
  expect(guideFor([{ code: "bots_absent" }], "wordpress")).toBe("logs_wordpress");
  expect(guideFor([{ code: "bots_absent" }], null)).toBe("logs_server");
});
