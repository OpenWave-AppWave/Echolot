import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { firm, providerCall, providerError, rawResponse, run, runStep, site } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import { FAKE_LOGIN, type Fake, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";
import { askNow, type Asker, prepare, reserve, storedAnswer } from "./calls";
import { monthCosts, runCost } from "./costs";
import type { Question } from "./endpoints";

const fake: Fake = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  fake.control({ reset: true });
  await db.delete(providerError);
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

let sites = 0;
async function asker(): Promise<Asker & { siteId: string; runStepId: string; unit: string; runId: string }> {
  const { id: siteId } = await newSite(`calls-${++sites}.example`);
  return { siteId, ...(await stepOf(siteId)), unit: "q1" };
}
async function stepOf(siteId: string) {
  await db.update(run).set({ status: "done" }).where(eq(run.siteId, siteId));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "cycle" }).returning();
  const [step] = await db.insert(runStep).values({ runId, position: 0, key: "ask", provider: "dataforseo" }).returning();
  return { runId, runStepId: step.id };
}
const params = { keyword: "serwis ekspresów", location_code: 2616, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: true } as const;
const daily = { endpoint: "google_results", params, rhythm: "daily" } as const satisfies Question;
const model = (repeat: number) => ({ endpoint: "chatgpt_model", params: { user_prompt: "Jaki serwis?", model_name: "gpt-example", max_output_tokens: 4096, web_search: false }, rhythm: "always_new", repeat }) as const satisfies Question;
const callsOf = (siteId: string) => db.select().from(providerCall).where(eq(providerCall.siteId, siteId)).orderBy(providerCall.createdAt);
const fault = (work: Promise<unknown>) =>
  work.then(
    () => "answered",
    (error: unknown) => (error instanceof StepError ? `${error.kind} ${error.code}` : String(error)),
  );

describe("[R.4] every call leaves its record and its raw answer", () => {
  it("keeps what was asked, what came back, what it cost and the body", async () => {
    const by = await asker();
    const answer = await askNow(daily, by);
    expect(answer).toMatchObject({ state: "done", reused: false, confirmed: "result" });
    const [call] = await callsOf(by.siteId);
    expect(call).toMatchObject({ endpoint: "google_results", mode: "live", runStepId: by.runStepId, unit: "q1", state: "done", cost: "0.0012", statusCode: 20000, askedLocation: 2616, askedLanguage: "pl", askedDevice: "mobile", returnedLocation: 2616, returnedLanguage: "pl", parameters: params });
    expect(call.durationMs).toBeGreaterThanOrEqual(0);
    expect(call.readAt).toEqual(answer.readAt);
    const again = await storedAnswer(call.id);
    expect(again.state === "done" && again.result).toEqual(answer.state === "done" && answer.result);
  });

  it("an answer for another place is paid and kept, and nobody gets it, also not later", async () => {
    const by = await asker();
    fake.control({ result: { location_code: 2840 }, once: true });
    expect(await fault(askNow(daily, by))).toBe("unit wrong_place");
    const [call] = await callsOf(by.siteId);
    expect(call).toMatchObject({ state: "wrong_place", returnedLocation: 2840, cost: "0.0012" });
    expect(await db.$count(rawResponse, eq(rawResponse.id, call.rawResponseId!))).toBe(1);
    expect(await fault(storedAnswer(call.id))).toBe("unit wrong_place");
    // The same unit does not buy it again; another step does, and is not given the wrong one.
    expect(await fault(askNow(daily, by))).toBe("unit wrong_place");
    expect(await askNow(daily, { siteId: by.siteId })).toMatchObject({ reused: false, state: "done" });
    expect(fake.sent).toHaveLength(2);
  });

  it("no results are an answer with a reason", async () => {
    const by = await asker();
    fake.control({ code: { status: 40102, at: "task", cost: 0.0012 }, once: true });
    const answer = await askNow(daily, by);
    expect(answer).toMatchObject({ state: "empty", reason: "no_results" });
    expect(answer).not.toHaveProperty("result");
  });

  it("[W.T] a question with % and + comes back as it was asked", async () => {
    const by = await asker();
    const answer = await askNow({ ...daily, params: { ...params, keyword: "rabat 50% c++" } }, by);
    expect(answer.state === "done" && answer.result[0]).toMatchObject({ keyword: "rabat 50% c++" });
  });
});

describe("[D.3] paid once", () => {
  it("two receivers of one question on one day cost one call, and the second knows when it was read", async () => {
    const by = await asker();
    const first = await askNow(daily, by);
    const second = await askNow(daily, { siteId: by.siteId, ...(await stepOf(by.siteId)), unit: "other" });
    expect(second).toMatchObject({ callId: first.callId, reused: true, readAt: first.readAt });
    expect(await callsOf(by.siteId)).toHaveLength(1);
  });

  it("20 at the same moment cost one call, and a set of 40 different ones never has more than 25 open", async () => {
    const { siteId } = await asker();
    fake.control({ slowMs: 150 });
    const answers = await Promise.all(Array.from({ length: 20 }, () => askNow(daily, { siteId })));
    expect(new Set(answers.map(({ callId }) => callId)).size).toBe(1);
    expect(fake.sent).toHaveLength(1);
    await Promise.all(Array.from({ length: 40 }, (_, i) => askNow({ ...daily, params: { ...params, keyword: `pytanie ${i}` } }, { siteId })));
    expect(fake.sent).toHaveLength(41);
    expect(fake.mostOpen).toBeLessThanOrEqual(25);
    expect(fake.mostOpen).toBeGreaterThan(5);
  });

  it("a question asked in the very moment its answer is stored is not paid again", async () => {
    const { siteId } = await asker();
    fake.control({ slowMs: 20 });
    const [rounds, atOnce] = [12, 20];
    for (let round = 0; round < rounds; round++)
      await Promise.all(
        Array.from({ length: atOnce }, async (_, i) => {
          const question = { ...daily, params: { ...params, keyword: `chwila ${round} ${i}` } };
          // The others look all around the moment the answer comes.
          await Promise.all([0, 20, 25, 30, 35, 40, 45, 50, 60, 70].map((ms) => new Promise((done) => setTimeout(done, ms)).then(() => askNow(question, { siteId }))));
        }),
      );
    expect(fake.sent).toHaveLength(rounds * atOnce);
  });

  it("yesterday's answer is not today's, by the clock of the site; a monthly step takes one up to 7 days old", async () => {
    const { siteId } = await asker();
    const zone = "Pacific/Auckland";
    await db.update(site).set({ timeZone: zone }).where(eq(site.id, siteId));
    const midnight = new Date((await db.execute<{ at: string }>(`select to_char((date_trunc('day', now() at time zone '${zone}') at time zone '${zone}') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at`)).rows[0].at);
    const stamp = (at: Date) => `${at.toISOString().slice(0, 19).replace("T", " ")} +00:00`;
    fake.control({ result: { datetime: stamp(new Date(midnight.getTime() - 1000)) }, once: true });
    const old = await askNow(daily, { siteId });
    expect(await askNow({ ...daily, rhythm: "monthly" }, { siteId })).toMatchObject({ callId: old.callId, reused: true });
    const today = await askNow({ ...daily, rhythm: "weekly" }, { siteId });
    expect(today.reused).toBe(false);
    expect(await askNow(daily, { siteId })).toMatchObject({ callId: today.callId });
  });

  it("answers of assistants are new every time, and three repetitions are three answers", async () => {
    const by = await asker();
    const three = [await askNow(model(1), by), await askNow(model(2), by), await askNow(model(3), by)];
    expect(new Set(three.map(({ callId }) => callId)).size).toBe(3);
    // After a restart each gets its own again.
    expect(await askNow(model(2), by)).toMatchObject({ callId: three[1].callId, reused: false });
    expect(await askNow(model(1), { siteId: by.siteId })).toMatchObject({ reused: false });
    expect(fake.sent).toHaveLength(4);
  });

  it("one unit with two questions is an error, never the answer to the other one", async () => {
    const by = await asker();
    await askNow(daily, by);
    expect(await fault(askNow({ ...daily, params: { ...params, device: "desktop" } }, by))).toBe("final unit_reused");
  });

  it("one site never gets what another one paid for", async () => {
    const [a, b] = [await asker(), await asker()];
    await askNow(daily, a);
    expect(await askNow(daily, b)).toMatchObject({ reused: false });
  });
});

describe("what goes wrong", () => {
  it("a call cut off after it was sent is not repeated", async () => {
    const by = await asker();
    fake.control({ breaks: "after", once: true });
    expect(await fault(askNow(daily, by))).toBe("unit outcome_unknown");
    expect(await fault(askNow(daily, by))).toBe("unit outcome_unknown");
    expect(fake.sent).toHaveLength(1);
    expect(await callsOf(by.siteId)).toMatchObject([{ state: "unknown", cost: null }]);
    expect((await monthCosts()).complete).toBe(false);
  });

  it("a failure that cost nothing is asked again at most 3 times; one that was charged is not", async () => {
    const by = await asker();
    fake.control({ code: { status: 50000, at: "task", cost: 0 } });
    for (const expected of ["retry provider_error", "retry provider_error", "retry provider_error", "unit provider_error"]) expect(await fault(askNow(daily, by))).toBe(expected);
    expect(fake.sent).toHaveLength(3);
    fake.control({ reset: true, code: { status: 50000, at: "task", cost: 0.0012 } });
    const other = { ...by, unit: "q2" };
    expect(await fault(askNow(daily, other))).toBe("unit provider_error");
    expect(await fault(askNow(daily, other))).toBe("unit provider_error");
    expect(fake.sent).toHaveLength(1);
  });

  it("[S.3] an empty balance stops everything, for a call outside a run too, and is asked again after the pause", async () => {
    const by = await asker();
    fake.control({ balance: 0 });
    expect(await fault(askNow(daily, by))).toBe("provider no_balance");
    expect(await db.select().from(providerError)).toMatchObject([{ provider: "dataforseo", code: "no_balance", pausedAt: expect.any(Date) }]);
    expect(await fault(askNow(daily, { siteId: by.siteId }))).toBe("provider no_balance");
    expect(fake.sent).toHaveLength(1);
    await db.delete(providerError);
    fake.control({ balance: 10 });
    expect(await askNow(daily, by)).toMatchObject({ state: "done" });
  });

  it("a module that is not active fails its question and stops nothing", async () => {
    const { siteId } = await asker();
    fake.control({ code: { status: 40204, at: "task", cost: 0 }, once: true });
    expect(await fault(askNow(daily, { siteId }))).toBe("unit module_inactive");
    expect(await db.select().from(providerError)).toEqual([]);
  });

  it("[K.1] without credentials nothing is sent, and the reason says so", async () => {
    vi.stubEnv("DATAFORSEO_LOGIN", "");
    vi.stubEnv("DATAFORSEO_PASSWORD", "");
    expect(await fault(askNow(daily, await asker()))).toBe("provider not_connected");
    vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
    vi.stubEnv("DATAFORSEO_PASSWORD", "wrong");
    expect(await fault(askNow(daily, await asker()))).toBe("provider not_connected".replace("not_connected", "credentials_refused"));
    vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
    // The provider's message repeats the header: it must be nowhere in what is stored.
    const stored = JSON.stringify([await db.select().from(providerCall), await db.select().from(providerError)]);
    expect(stored).not.toContain("Basic");
  });

  it("[W.T] a market or platform the mentions do not cover is refused before paying", async () => {
    const { siteId } = await asker();
    const { host } = (await db.select().from(site).where(eq(site.id, siteId)))[0];
    const mentions = (platform: "google" | "chat_gpt", location_code: number) => ({ endpoint: "mentions", params: { target: [{ domain: host, include_subdomains: true }], platform, location_code, language_code: "pl", limit: 10 }, rhythm: "monthly" }) as const satisfies Question;
    expect(await fault(askNow(mentions("chat_gpt", 2616), { siteId }))).toBe("unit not_supported");
    expect(await fault(askNow(mentions("google", 2004), { siteId }))).toBe("unit not_supported");
    expect(await askNow(mentions("google", 2616), { siteId })).toMatchObject({ state: "done", confirmed: "echo" });
    const paths = fake.log.map(({ path }) => path);
    // The list of markets was read once for all three, or today already for another site.
    expect(paths.filter((path) => path.endsWith("locations_and_languages")).length).toBeLessThanOrEqual(1);
    expect(paths.filter((path) => !path.endsWith("locations_and_languages"))).toEqual(["ai_optimization/llm_mentions/search_mentions/live"]);
  });

  it("[W4a] [W4d] [W4e] every reading of the site's surroundings goes through the door and says what it confirmed", async () => {
    const { siteId } = await asker();
    const { host: target } = (await db.select().from(site).where(eq(site.id, siteId)))[0];
    await db.insert(firm).values({ siteId, name: "Rywal", host: "rywal.example", reason: "{}" });
    const place = { location_code: 2616, language_code: "pl" } as const;
    const [rank_scale, dofollow, rhythm] = ["one_hundred", ["dofollow", "=", true], "monthly"] as const;
    const readings: [Question, string][] = [
      [{ endpoint: "site_rank", params: { target, ...place }, rhythm }, "result"],
      [{ endpoint: "site_pages", params: { target, ...place, limit: 20 }, rhythm }, "result"],
      [{ endpoint: "sites_traffic", params: { targets: [target, "rywal.example"], ...place, item_types: ["organic"] }, rhythm }, "result"],
      [{ endpoint: "phrase_gap", params: { target1: "rywal.example", target2: target, ...place, intersections: false, item_types: ["organic"], limit: 100 }, rhythm }, "result"],
      [{ endpoint: "links_summary", params: { target, rank_scale }, rhythm }, "none"],
      [{ endpoint: "links_domains", params: { target, limit: 1000, order_by: ["rank,desc"], backlinks_filters: [...dofollow], filters: ["first_seen", ">", "2026-11-01 00:00:00 +00:00"], rank_scale }, rhythm }, "none"],
      [{ endpoint: "links_anchors", params: { target, limit: 20, order_by: ["referring_main_domains,desc"], rank_scale }, rhythm }, "none"],
      [{ endpoint: "links_ranks", params: { targets: [target, "rywal.example"], rank_scale }, rhythm }, "none"],
      [{ endpoint: "links_spam", params: { targets: [target, "rywal.example"] }, rhythm }, "none"],
      [{ endpoint: "links_places", params: { targets: { "1": "rywal.example" }, exclude_targets: [target], intersection_mode: "partial", backlinks_filters: [...dofollow], limit: 1000, rank_scale }, rhythm }, "none"],
      [{ endpoint: "ads", params: { target: "rywal.example", location_code: 2616, depth: 40 }, rhythm }, "echo"],
      [{ endpoint: "brand_mentions", params: { keyword: '"Serwis Kowalski"', internal_list_limit: 20 }, rhythm }, "none"],
      [{ endpoint: "links_broken", params: { target, mode: "one_per_domain", filters: ["is_broken", "=", true], order_by: ["domain_from_rank,desc"], limit: 100, rank_scale }, rhythm }, "none"],
      [{ endpoint: "brand_pages", params: { keyword: '"Serwis Kowalski"', search_mode: "one_per_domain", filters: ["main_domain", "<>", target], order_by: ["domain_rank,desc"], limit: 50, rank_scale }, rhythm }, "none"],
      [{ endpoint: "brand_trend", params: { keyword: '"Serwis Kowalski"', date_from: "2026-01-01", date_group: "month" }, rhythm }, "none"],
      [{ endpoint: "video_results", params: { keyword: "naprawa ekspresu", ...place, block_depth: 20 }, rhythm }, "result"],
      [{ endpoint: "listings", params: { title: "Serwis Kowalski", limit: 20 }, rhythm }, "none"],
    ];
    for (const [question, confirmed] of readings) expect(await askNow(question, { siteId }), question.endpoint).toMatchObject({ state: "done", confirmed });
  });

  it("[W.T] a website of somebody else is refused in every form the provider takes websites in", async () => {
    const { siteId } = await asker();
    const { host } = (await db.select().from(site).where(eq(site.id, siteId)))[0];
    const [rank_scale, rhythm] = ["one_hundred", "monthly"] as const;
    const foreign: Question[] = [
      { endpoint: "links_places", params: { targets: { "1": "somebody-else.example" }, exclude_targets: [host], intersection_mode: "partial", backlinks_filters: ["dofollow", "=", true], limit: 10, rank_scale }, rhythm },
      { endpoint: "sites_traffic", params: { targets: [host, "somebody-else.example"], location_code: 2616, language_code: "pl", item_types: ["organic"] }, rhythm },
      { endpoint: "links_summary", params: { target: "somebody-else.example", rank_scale }, rhythm },
    ];
    for (const question of foreign) expect(await fault(askNow(question, { siteId })), question.endpoint).toBe("unit website_not_ours");
    expect(fake.sent).toEqual([]);
  });

  it("a website that is not the site's or a stored firm's is refused before paying", async () => {
    const { siteId } = await asker();
    const visit = (url: string) => ({ endpoint: "page_visit", params: { url, accept_language: "pl", enable_javascript: false }, rhythm: "always_new", repeat: 1 }) as const satisfies Question;
    for (const url of ["https://somebody-else.example/", "http://169.254.169.254/latest"]) expect(await fault(askNow(visit(url), { siteId }))).toBe("unit website_not_ours");
    expect(fake.sent).toEqual([]);
  });
});

it("the month's total is the sum of what the provider charged, to the last digit, also after a site is removed", async () => {
  await db.delete(site);
  const before = await monthCosts();
  const [a, b] = [await asker(), await asker()];
  await askNow(daily, a);
  await askNow(model(1), { ...a, unit: "m" });
  await askNow(daily, b);
  const costs = await monthCosts();
  const sum = (Math.round(Number(before.total) * 1e8) + 320 * 1e4) / 1e8;
  expect(Number(costs.total)).toBe(sum);
  expect(costs.sites.find(({ siteId }) => siteId === a.siteId)).toMatchObject({ cost: "0.0308", calls: 2 });
  expect(await runCost(a.runId)).toMatchObject({ total: "0.0308", complete: true });
  await db.delete(site).where(eq(site.id, a.siteId));
  expect((await monthCosts()).total).toBe(costs.total);
  expect(await db.$count(providerCall, and(eq(providerCall.siteId, a.siteId)))).toBe(0);
});

it("[R.4] an order still waiting in the queue is not waited for when the same is asked at once", async () => {
  const by = await asker();
  const ordered = await reserve(await prepare(daily, by), by, "queue");
  if (ordered === "busy") throw new Error("busy");
  await db.update(providerCall).set({ state: "ordered" }).where(eq(providerCall.id, ordered.call.id));
  expect(await fault(askNow(daily, by))).toBe("later in_queue");
  expect(fake.sent).toHaveLength(0);
});
