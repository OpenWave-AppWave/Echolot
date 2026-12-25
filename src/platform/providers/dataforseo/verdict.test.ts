import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Answer } from "./calls";
import { KNOWN_CODES, meaningOf } from "./codes";
import { encodeQuestion, ENDPOINTS, type EndpointName, endpoint } from "./endpoints";
import { readSerp } from "./serp";
import { judge, openAnswer, type Task } from "./verdict";
import { readVisit } from "./visit";

const fixture = (name: string) => (JSON.parse(readFileSync(`src/test/dataforseo/fixtures/${name}.json`, "utf8")) as { result: Record<string, unknown>[] }).result;
const search = { keyword: "serwis ekspresów", location_code: 2616, language_code: "pl", device: "mobile", depth: 20, load_async_ai_overview: true };
const asked = { endpoint: endpoint("google_results"), parameters: search };
const good = (change: Record<string, unknown> = {}, task: Partial<Task> = {}): Task => ({ id: "t", status_code: 20000, cost: 0.0012, data: { ...search }, result: [{ ...fixture("google_results")[0], keyword: search.keyword, location_code: 2616, language_code: "pl", ...change }], ...task });

describe("statuses of the provider", () => {
  it("every documented one has a meaning, and one the app does not know is an error with its number", () => {
    expect(KNOWN_CODES.length).toBe(56);
    for (const code of KNOWN_CODES) expect(meaningOf(code).code, String(code)).toMatch(/^[a-z_]{2,40}$/);
    expect(meaningOf(40502)).toEqual({ meaning: "ours", code: "request_refused" });
    expect(meaningOf(49999)).toEqual({ meaning: "unknown", code: "status_49999" });
    expect(judge(good({}, { status_code: 49999, cost: 0, result: null }), asked)).toMatchObject({ state: "failed", code: "status_49999" });
  });

  it("success outside and an error inside is an error; only what cost nothing may be asked again", () => {
    const opened = openAnswer({ httpStatus: 200, json: { status_code: 20000, tasks: [{ status_code: 40101, cost: 0, result: null }] } });
    expect("tasks" in opened && judge(opened.tasks[0], asked)).toMatchObject({ state: "released", code: "provider_error" });
    expect(judge(good({}, { status_code: 40101, cost: 0.0012, result: null }), asked).state).toBe("failed");
    expect(judge(good({}, { status_code: 40101, cost: undefined, result: null }), asked).state).toBe("failed");
    expect(openAnswer({ httpStatus: 200, json: { status_code: 40200, tasks: null } })).toMatchObject({ meaning: "stopped", code: "no_balance" });
    // A refusal of the whole request that was charged, or may have been, is not taken for free.
    const refused = (rest: object) => openAnswer({ httpStatus: 200, json: { status_code: 50000, tasks: null, ...rest } });
    expect(refused({ cost: 0, tasks: [{ status_code: 50000, cost: 0 }] })).toMatchObject({ meaning: "passing" });
    for (const rest of [{ cost: 0.0012 }, { tasks: [{ status_code: 50000, cost: 0.0012 }] }, { tasks: [{ status_code: 50000 }] }]) expect(refused(rest), JSON.stringify(rest)).toMatchObject({ meaning: "unknown" });
    expect(openAnswer({ httpStatus: 401, json: null })).toMatchObject({ code: "credentials_refused" });
    expect(openAnswer({ httpStatus: 502, json: null })).toMatchObject({ meaning: "unknown", code: "not_understood" });
    expect(openAnswer({ httpStatus: 200, json: { status_code: 20000, tasks: null } })).toMatchObject({ code: "not_understood" });
  });
});

it("a crawl that is still under way is waited for, not read as a finished one", () => {
  const crawl = { endpoint: endpoint("site_crawl"), parameters: {} };
  const task = (crawl_progress: string): Task => ({ id: "t", status_code: 20000, cost: 0, data: {}, result: [{ ...fixture("site_crawl")[0], crawl_progress }] });
  expect(judge(task("in_progress"), crawl)).toMatchObject({ state: "queued", code: null });
  expect(judge(task("finished"), crawl)).toMatchObject({ state: "done" });
});

describe("[R.4] an answer counts only for what was asked", () => {
  it("takes the provider's own time as the date of the result", () => {
    expect(judge(good({ datetime: "2026-12-20 23:59:00 +00:00" }), asked)).toMatchObject({ state: "done", readAt: new Date("2026-12-20T23:59:00Z"), returnedLocation: 2616, returnedLanguage: "pl" });
  });

  it.each([
    [{ location_code: 2840 }, {}, "wrong_place", "wrong_place"],
    [{ language_code: "en" }, {}, "wrong_place", "wrong_place"],
    [{ location_code: null }, {}, "wrong_place", "place_unconfirmed"],
    [{}, { data: { ...search, device: "desktop" } }, "wrong_place", "wrong_place"],
    [{}, { data: { ...search, location_code: 2840 }, status_code: 40102, result: null }, "wrong_place", "no_results"],
    [{ keyword: "serwis" }, {}, "failed", "question_changed"],
    // Broken, not "no results": nobody may read it as a site that is absent.
    [{ items_count: 12, items: null }, {}, "failed", "not_understood"],
    [{ items_count: 12, items: "none" }, {}, "failed", "not_understood"],
    [{ items_count: 12, items: undefined }, {}, "failed", "not_understood"],
    [{ items_count: null, items: null }, {}, "failed", "not_understood"],
    [{ items_count: 19 }, {}, "failed", "not_understood"],
    [{ items_count: 0, items: null, item_types: ["organic"] }, {}, "failed", "not_understood"],
    [{ items_count: 12, items: [] }, {}, "failed", "not_understood"],
    [{ items_count: null, items: [] }, {}, "failed", "not_understood"],
    [{ total_count: 12, count: 0, items: null }, {}, "failed", "not_understood"],
    [{ items_count: 12, total_count: 0, count: 0, items: [] }, {}, "failed", "not_understood"],
    [{}, { result: null }, "failed", "not_understood"],
    [{}, { result: [] }, "failed", "not_understood"],
  ])("refuses %j %j", (result, task, state, code) => {
    expect(judge(good(result, task), asked)).toMatchObject({ state, code });
  });

  it("no results are an answer without a number, and a partial one stays partial", () => {
    expect(judge(good({}, { status_code: 40102, result: null }), asked)).toMatchObject({ state: "empty", code: "no_results" });
    expect(judge(good({ items_count: 0, items: null, item_types: null }), asked)).toMatchObject({ state: "empty", code: "no_results" });
    // A search of business listings that finds no firm.
    expect(judge(good({ total_count: 0, count: 0, items_count: undefined, items: null, item_types: null }), asked)).toMatchObject({ state: "empty", code: "no_results" });
    expect(judge(good({}, { status_code: 40102, result: null }), asked).returnedLocation).toBe(2616);
    expect(judge(good({}, { status_code: 40102, result: null, data: null }), asked)).toMatchObject({ state: "empty", returnedLocation: null });
    expect(judge(good({}, { status_code: 40106 }), asked)).toMatchObject({ state: "partial", code: "partial" });
  });
});

const answer = (change: Partial<Answer<"google_results">> & { result?: unknown[] } = {}, parameters: Record<string, unknown> = search) =>
  ({ callId: "c", rawResponseId: "r", endpoint: "google_results", parameters, readAt: new Date(), reused: false, confirmed: "result", state: "done", result: good().result, ...change }) as Answer<"google_results">;

it("[R.4] an answer that can only repeat our place has to repeat it", () => {
  const place = { location_code: 2616, language_code: "pl" };
  const mentions = { endpoint: endpoint("mentions"), parameters: { target: [{ keyword: "serwis" }], platform: "google", ...place, limit: 10 } };
  const said = (data: Record<string, unknown> | null) => judge({ status_code: 20000, data, result: fixture("mentions") }, mentions);
  expect(said(place)).toMatchObject({ state: "done" });
  for (const data of [null, {}, { location_code: 2616 }, { language_code: "pl" }]) expect(said(data)).toMatchObject({ state: "wrong_place", code: "place_unconfirmed" });
});

it("[W0.3] [W1.4] what is read about a website asks for that website only, and counts as an answer", () => {
  const filters = ["domain", "=", "kowalski.example"];
  const PLACE = { location_code: 2616, language_code: "pl" };
  const questions = {
    page_text: { url: "https://kowalski.example/", enable_javascript: false, markdown_view: true },
    domain_technologies: { target: "kowalski.example" },
    domain_age: { filters, limit: 1 },
    listings: { filters, limit: 10 },
    site_competitors: { target: "kowalski.example", ...PLACE, exclude_top_domains: true, limit: 20 },
  } as const;
  for (const [name, parameters] of Object.entries(questions)) {
    const one = endpoint(name as EndpointName);
    expect(one.params.safeParse(parameters).success, name).toBe(true);
    expect(judge({ status_code: 20000, data: parameters, result: [{ ...fixture(name)[0], ...("location_code" in parameters && PLACE) }] }, { endpoint: one, parameters }), name).toMatchObject({ state: "done" });
    // Without the website the provider would give, and charge for, everybody's rows.
    for (const key of ["filters", "target", "url"].filter((key) => key in parameters)) expect(one.params.safeParse({ ...parameters, [key]: undefined }).success, name).toBe(false);
  }
  expect(endpoint("domain_age").params.safeParse({ filters: ["domain", "like", "%"], limit: 1 }).success).toBe(false);
  const elsewhere = { ...fixture("site_competitors")[0], ...PLACE, location_code: 2840 };
  expect(judge({ status_code: 20000, data: questions.site_competitors, result: [elsewhere] }, { endpoint: endpoint("site_competitors"), parameters: questions.site_competitors })).toMatchObject({ state: "wrong_place" });
});

describe("[D.3] one read serves every receiver", () => {
  it("reads each block the method names", () => {
    const serp = readSerp(answer());
    for (const [name, block] of Object.entries(serp)) expect(block.state, name).toBe("present");
    expect(serp.organic).toMatchObject({ items: [{ domain: "rywal.example", rank_group: 1 }, { domain: "example.com", rank_group: 2 }, {}] });
  });

  it("a block with a row that cannot be read is not known: the row may be the site", () => {
    const page = good().result![0] as { items: { type: string }[] };
    const items = page.items.map((item, i) => (i === page.items.findIndex(({ type }) => type === "organic") ? { ...item, url: 7 } : item));
    expect(readSerp(answer({ result: [{ ...page, items }] })).organic).toEqual({ state: "unknown" });
  });

  it("a block that was not asked for, or that a partial answer lacks, is not known, never none", () => {
    const without = [{ ...(good().result![0] as object), items: [], item_types: [] }];
    const daily = { ...search, load_async_ai_overview: false };
    expect(readSerp(answer({ result: without })).ai_overview).toEqual({ state: "none" });
    expect(readSerp(answer({ result: without }, daily)).ai_overview).toEqual({ state: "unknown" });
    expect(readSerp(answer({ result: without }, daily)).local_pack).toEqual({ state: "none" });
    expect(readSerp(answer({ result: without, state: "partial" })).local_pack).toEqual({ state: "unknown" });
    const later = [{ items: [{ type: "ai_overview", asynchronous_ai_overview: true, markdown: null }], item_types: ["ai_overview"] }];
    expect(readSerp(answer({ result: later }, daily)).ai_overview).toEqual({ state: "unknown" });
  });
});

describe("[W.T] traps of the tools", () => {
  const accepts = (name: EndpointName, params: unknown) => endpoint(name).params.safeParse(params).success;
  const place = { location_code: 2616, language_code: "pl" };

  it("3. Bing refuses site: and 5. nothing is asked without a place", () => {
    const bing = { keyword: "serwis", ...place, device: "desktop", depth: 10 };
    expect(accepts("bing_results", bing)).toBe(true);
    expect(accepts("bing_results", { ...bing, keyword: "serwis site:example.com" })).toBe(false);
    for (const [name, { params }] of Object.entries(ENDPOINTS)) {
      if (!("location_code" in params.shape)) continue;
      const { location_code, ...withoutPlace } = params.shape;
      expect(location_code.safeParse(undefined).success, name).toBe(false);
      // Trends and advertisers are counted for a whole country, whatever its language.
      if (name === "phrase_trend" || name === "ads") continue;
      expect("language_code" in withoutPlace && withoutPlace.language_code.safeParse(undefined).success, name).toBe(false);
      expect("language_code" in withoutPlace, name).toBe(true);
    }
    // Listings of everybody are never asked for: a website, a name, or a category in one place.
    expect(accepts("listings", { limit: 10 })).toBe(false);
    expect(accepts("listings", { categories: ["coffee_machine_repair"], limit: 10 })).toBe(false);
    expect(accepts("listings", { categories: ["coffee_machine_repair"], location_coordinate: "50.06,19.94,20", limit: 10 })).toBe(true);
    // Mentions are counted for the exact name, not for any of its words.
    expect(accepts("brand_mentions", { keyword: "Serwis Kowalski", internal_list_limit: 20 })).toBe(false);
    // A name of a place is refused: only a code from the provider's list says which one is meant.
    expect(accepts("google_results", { ...search, location_name: "Poland" })).toBe(false);
  });

  it("4. the model and the assistant's own interface are told apart, and 9. neither is ever reused", () => {
    expect(ENDPOINTS.chatgpt_model.answers).toBe("model");
    expect(ENDPOINTS.chatgpt_answer.answers).toBe("assistant");
    // @ts-expect-error an answer of an assistant has no rhythm in which an old one would do
    const old: import("./endpoints").Question<"chatgpt_answer"> = { endpoint: "chatgpt_answer", params: { keyword: "a", ...place, force_web_search: true }, rhythm: "daily" };
    expect(old).toBeDefined();
  });

  it("6. a visit under a bot's name proves only a block", () => {
    const visit = (status: number | null) => readVisit({ state: "done", result: [{ items: [{ status_code: status }] }] } as Answer<"page_visit">);
    expect([200, 403, 503, null].map(visit)).toEqual(["no_block_seen", "blocked", "blocked", "unknown"]);
  });

  it("7. an empty answer of Labs asks for a live search", () => {
    const labs = { endpoint: endpoint("site_phrases"), parameters: { target: "example.com", ...place, limit: 10 } };
    expect(judge({ status_code: 20000, data: {}, result: [{ location_code: 2616, language_code: "pl", items_count: 0, items: null }] }, labs)).toMatchObject({ state: "empty", code: "confirm_live" });
  });

  it("10. signs the provider would change are sent encoded", () => {
    expect(encodeQuestion("rabat 50% c++")).toBe("rabat 50%25 c%2B%2B");
    expect(accepts("google_results", { ...search, keyword: "%".repeat(300) })).toBe(false);
  });
});
