import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { startFakeIndexNow } from "@/test/indexnow/server";
import { tell } from ".";

const MESSAGE = { host: "www.example.com", key: "invented-key-1", keyLocation: "https://www.example.com/invented-key-1.txt", urlList: ["https://www.example.com/", "https://www.example.com/oferta"] };
let fake: Awaited<ReturnType<typeof startFakeIndexNow>>;
beforeAll(async () => {
  fake = await startFakeIndexNow();
});
beforeEach(() => {
  vi.stubEnv("INDEXNOW_TEST_URL", fake.url);
  vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3004");
  fake.control({ reset: true });
});
afterAll(() => fake.close());

it("[C10] one request carries the host, the key, where its file is and the addresses, and nothing else", async () => {
  expect(await tell(MESSAGE)).toMatchObject({ accepted: true, code: null });
  expect(fake.asked).toEqual([{ path: "POST /indexnow", body: MESSAGE }]);
});

it.each([
  [202, true, "indexnow_key_pending"], [400, false, "indexnow_not_valid"], [403, false, "indexnow_key_refused"], [422, false, "indexnow_urls_refused"],
  [429, false, "too_many"], [503, false, "provider_error"], [302, false, "not_understood"],
])("[C10] the answer %i: accepted %s, %s", async (status, accepted, code) => {
  fake.control({ status, text: "as it said it" });
  const { raw, ...answer } = await tell(MESSAGE);
  expect(answer).toEqual({ accepted, code });
  expect(JSON.parse(gunzipSync(raw!.packed).toString())).toEqual({ status, body: "as it said it" });
  expect(fake.asked).toHaveLength(1);
});

it("[C10] a server that does not answer has accepted nothing", async () => {
  vi.stubEnv("INDEXNOW_TEST_URL", "http://127.0.0.1:9");
  expect(await tell(MESSAGE)).toEqual({ accepted: false, code: "not_sent", raw: null });
});

it("[C10] a message that was sent and not answered in time is no refusal: nobody knows", async () => {
  fake.control({ silent: true });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const answer = tell(MESSAGE);
    while (!fake.asked.length) await new Promise((done) => setImmediate(done));
    vi.advanceTimersByTime(60_000);
    expect(await answer).toEqual({ accepted: false, code: "no_answer", raw: null });
  } finally {
    vi.useRealTimers();
  }
});
