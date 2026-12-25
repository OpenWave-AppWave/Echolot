import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { startFakeBotAddresses } from "@/test/bot-addresses/server";
import { hasName, readList } from ".";

let fake: Awaited<ReturnType<typeof startFakeBotAddresses>>;
beforeAll(async () => {
  fake = await startFakeBotAddresses();
});
beforeEach(() => {
  vi.stubEnv("BOT_ADDRESSES_TEST_URL", fake.url);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
  fake.control({ reset: true });
});
afterAll(() => fake.close());

it("[W2.6] a list gives its networks and its own date, which is in UTC", async () => {
  expect(await readList("gptbot")).toEqual({ ranges: ["192.0.2.0/24", "2001:db8:b07::/48"], publishedAt: new Date("2026-12-01T02:00:07.123Z") });
  expect(fake.asked).toEqual(["gptbot"]);
});

it.each([
  [{ status: 503 }, "provider_error"], [{ status: 301 }, "not_understood"], [{ text: "<html>" }, "not_understood"], [{ ranges: [] }, "not_understood"],
  [{ ranges: ["192.0.2.0/24", "0.0.0.0/0"] }, "not_understood"], [{ ranges: ["::/0"] }, "not_understood"], [{ ranges: ["192.0.2.0"] }, "not_understood"], [{ ranges: ["192.0.2.0/33"] }, "not_understood"], [{ ranges: ["example.com/24"] }, "not_understood"],
])("[W2.6] the answer %j is no list: %s", async (behaviour, code) => {
  fake.control(behaviour);
  await expect(readList("claude")).rejects.toThrow(code);
});

it("[W2.6] an address has the name of a bot only when the name leads back to it", async () => {
  const dns = (name: string, addresses: string[]) => ({ reverse: async () => [name], resolve4: async () => addresses, resolve6: async () => [] }) as unknown as Parameters<typeof hasName>[2];
  const ask = (name: string, addresses: string[]) => hasName("192.0.2.9", ["search.msn.com"], dns(name, addresses));
  expect(await ask("msnbot-192-0-2-9.search.msn.com", ["192.0.2.9"])).toBe(true);
  expect(await ask("msnbot-192-0-2-9.search.msn.com", ["192.0.2.8"])).toBe(false);
  expect(await ask("search.msn.com.example.com", ["192.0.2.9"])).toBe(false);
  expect(await ask("evilsearch.msn.com", ["192.0.2.9"])).toBe(false);
  expect(await hasName("192.0.2.9", ["search.msn.com"], { reverse: () => Promise.reject(new Error("ETIMEOUT")) } as unknown as Parameters<typeof hasName>[2])).toBe(false);
  expect(await hasName("192.0.2.9", ["search.msn.com"])).toBe(false);
});
