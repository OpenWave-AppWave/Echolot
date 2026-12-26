import { describe, expect, it } from "vitest";
import { PLATFORMS } from "@/platform/db/answer-kinds";
import type { Answer } from "@/platform/providers/dataforseo";
import { ENDPOINTS } from "@/platform/providers/dataforseo/endpoints";
import { collectedOf, coverageOf, questionsFor } from "./coverage";
import { newest } from "./plan";
import { ASKING } from "./platforms";
import { type Read, readAiMode, readApp, readModel, readOverview, sourcesOf } from "./read";
import { judge } from "./valid";

const answer = (result: unknown, more: object = {}) => ({ state: "done", result: [result], parameters: { load_async_ai_overview: true }, ...more }) as unknown as Answer<"google_results">;
const source = { url: "https://poradnik.example/serwis", host: "poradnik.example", title: "Jak wybrać serwis", cited: true };
const read = (values: Partial<Read> = {}): Read => ({ shown: "answer", text: "Polecam Serwis Kowalski.", model: null, sources: [source], queries: [], businesses: [], searched: true, full: false, ...values });
const broken = (values: Partial<Read>) => judge(read(values));

describe("[O.3] what counts as an answer", () => {
  it("a refusal, another language and a long text that speaks of signing in are answers", () => {
    expect(broken({ text: "I'm sorry, I can't recommend a specific company." })).toEqual({ state: "valid", basis: "searched" });
    expect(broken({ text: "Ich empfehle die Werkstatt Kowalski." })).toEqual({ state: "valid", basis: "searched" });
    expect(broken({ text: `${"Serwis przyjmuje zgłoszenia w portalu klienta. ".repeat(12)}Log in to continue.` }).state).toBe("valid");
  });

  it("an empty text, an error, a request to sign in and a cut text are errors with their reason", () => {
    expect(broken({ text: "" })).toEqual({ state: "error", reason: "empty" });
    expect(broken({ text: "Something went wrong. Please try again later.", sources: [] })).toEqual({ state: "error", reason: "error_text" });
    expect(broken({ text: "Zaloguj się, aby kontynuować rozmowę.", sources: [] })).toEqual({ state: "error", reason: "sign_in" });
    for (const text of ["Zaloguj się lub zarejestruj, aby kontynuować", "Zaloguj się albo załóż konto, żeby czatować.", "Log in or sign up to continue"]) expect(broken({ text, sources: [], searched: false }), text).toEqual({ state: "error", reason: "sign_in" });
    expect(broken({ shown: "unreadable", text: "" })).toEqual({ state: "error", reason: "not_understood" });
    for (const text of ["Oto polecane serwisy w Krakowie:", "**Polecane serwisy:**", "Polecam trzy serwisy: Kowalski,", "1. **Serwis Kowalski**\n2. **Serwis Now", "Zobacz [cennik", "Zobacz [cennik](https://kowalski.exa"]) expect(broken({ text }), text).toEqual({ state: "error", reason: "cut_off" });
    expect(broken({ full: true })).toEqual({ state: "error", reason: "cut_off" });
    for (const text of ["**Serwis Kowalski** działa od 2001", "Zobacz [cennik](https://kowalski.example/a)", "| Firma | Cena |\n| --- | --- |\n| Kowalski | 200 zł |"]) expect(broken({ text }).state, text).toBe("valid");
  });

  it("an announcement that nothing follows is broken also when it comes twice, and a search that found nothing is an answer", () => {
    for (const text of ["Sprawdzę aktualne serwisy w Krakowie.", "Let me search for repair shops in Kraków..."]) expect(judge(read({ text, sources: [] }), true), text).toEqual({ state: "error", reason: "cut_off" });
    expect(judge(read({ text: "Sprawdzę to. Nie znalazłem informacji o tej firmie.", sources: [] }), true)).toEqual({ state: "valid", basis: "unnamed" });
    for (const text of ["Sprawdzam dostępne źródła, ale nie znalazłem informacji o tej firmie.", "Let me check my knowledge: I don't have any information about this firm."]) {
      expect(judge(read({ text, sources: [] }), true), text).toEqual({ state: "valid", basis: "unnamed" });
      expect(judge(read({ text, sources: [], searched: false })), text).toEqual({ state: "valid", basis: "memory" });
    }
    expect(broken({ text: "Oto firmy w pobliżu:", sources: [], businesses: [{ title: "Serwis Kowalski", url: null, rating: null, votes: null }], searched: false }).state).toBe("valid");
  });

  it("a short answer that names its sources may speak of signing in", () => {
    expect(broken({ text: "Wejdź do portalu klienta i zaloguj się, aby sprawdzić status naprawy." })).toEqual({ state: "valid", basis: "searched" });
  });

  it("no overview is a record of its own, and one that was announced and not given is an error, not an absence", () => {
    expect(broken({ shown: "none", text: "" })).toEqual({ state: "none" });
    expect(broken({ shown: "unknown", text: "" })).toEqual({ state: "error", reason: "not_known" });
  });

  it("a very long line is judged at once", () => {
    const start = performance.now();
    broken({ text: "[**".repeat(200_000) });
    expect(performance.now() - start).toBeLessThan(500);
  });
});

it("[O.6] an answer that names a source searched, one that does not remembers; a search that names nothing is asked again, and is an answer when it does so twice", () => {
  expect(broken({})).toEqual({ state: "valid", basis: "searched" });
  expect(broken({ sources: [], searched: false })).toEqual({ state: "valid", basis: "memory" });
  expect(broken({ sources: [], searched: true })).toEqual({ state: "error", reason: "no_sources" });
  expect(broken({ sources: [{ ...source, cited: false }], searched: true })).toEqual({ state: "error", reason: "no_sources" });
  const unknown = read({ text: "Nie znalazłem informacji o tej firmie.", sources: [], searched: true });
  expect(judge(unknown, true)).toEqual({ state: "valid", basis: "unnamed" });
  for (const values of [{ text: "" }, { full: true }]) expect(judge({ ...unknown, ...values }, true).state).toBe("error");
});

describe("[W5b.rec] what is read from each platform", () => {
  it("the app: its text, the pages it cites before those it only found, its searches and the local firms", () => {
    const local = { type: "chat_gpt_local_businesses", items: [{ title: "Serwis Kowalski", url: "https://kowalski.example/", rating: { value: 4.8, votes_count: 12 } }, { title: null }] };
    const given = readApp(answer({ model: "gpt-example", markdown: "Polecam.", sources: [{ url: source.url, title: source.title }], search_results: [{ url: source.url }, { url: "https://www.rywal.example/", title: "Rywal" }], fan_out_queries: ["serwis"], items: [local] }));
    expect(given).toEqual({
      shown: "answer", text: "Polecam.", model: "gpt-example", queries: ["serwis"], searched: true, full: false,
      sources: [source, { url: "https://www.rywal.example/", host: "rywal.example", title: "Rywal", cited: false }],
      businesses: [{ title: "Serwis Kowalski", url: "https://kowalski.example/", rating: 4.8, votes: 12 }],
    });
  });

  it("a model: only its message, never its reasoning, with the direct address of a source", () => {
    const given = readModel(answer({ model_name: "gemini-example", output_tokens: 20, web_search: true, items: [{ type: "reasoning", sections: [{ type: "summary_text", text: "Secret" }] }, { type: "message", sections: [{ text: "Raz. ", annotations: [{ title: "x", url: "https://redirect.example/1", direct_url: source.url }] }, { text: "Dwa.", annotations: null }] }] }));
    expect(given).toMatchObject({ text: "Raz. Dwa.", model: "gemini-example", searched: true, full: false, sources: [{ url: source.url, title: "x", cited: true }] });
    expect(readModel(answer({ output_tokens: 4096, items: [] })).full).toBe(true);
  });

  it("Google: the overview and AI Mode with the pages named by the whole and by its parts", () => {
    const block = { type: "ai_overview", markdown: "Kilka firm.", references: [{ url: source.url, title: source.title }], items: [{ references: [{ url: "https://rywal.example/" }], components: [{ references: [{ url: "https://trzeci.example/" }] }] }] };
    for (const given of [readOverview(answer({ item_types: ["ai_overview"], items: [block] })), readAiMode(answer({ items: [block] }))]) {
      expect(given.text).toBe("Kilka firm.");
      expect(given.sources.map(({ host }) => host)).toEqual(["poradnik.example", "rywal.example", "trzeci.example"]);
    }
    expect(readOverview(answer({ item_types: ["organic"], items: [{ type: "organic", rank_absolute: 1, rank_group: 1, url: source.url, domain: source.host }] })).shown).toBe("none");
    for (const nothing of [answer({ item_types: ["organic"], items: [] }), { ...answer(null), state: "empty", reason: "no_results" } as Answer<"google_results">]) expect(judge(readOverview(nothing))).toEqual({ state: "error", reason: "empty" });
    expect(readAiMode({ state: "empty", reason: "no_results" } as Answer<"google_ai_mode">)).toMatchObject({ shown: "answer", text: "" });
  });

  it("[O.6] what found pages, asked the web or lists local firms has searched, also when no flag says so", () => {
    const said = [{ type: "message", sections: [{ text: "Polecam." }] }];
    for (const more of [{ search_results: [{ url: source.url }] }, { fan_out_queries: ["serwis"] }]) expect(readModel(answer({ web_search: null, items: said, ...more })).searched).toBe(true);
    expect(readModel(answer({ web_search: false, items: said })).searched).toBe(false);
    expect(readApp(answer({ markdown: "Polecam.", items: [{ type: "chat_gpt_local_businesses", items: [{ title: "Serwis Kowalski" }] }] })).searched).toBe(true);
  });

  it("an address that is not of the web is no source, and the same one counts once", () => {
    expect(sourcesOf([{ url: "javascript:alert(1)" }, { url: "not an address" }, { url: null }, { url: source.url }, { url: `${source.url}#:~:text=a` }, { url: "data:text/html,x" }])).toHaveLength(1);
  });

  it("an answer in an unknown form is an error that says so", () => {
    for (const readAs of [readApp, readModel, readAiMode]) expect(judge(readAs(answer("text"))), readAs.name).toEqual({ state: "error", reason: "not_understood" });
  });
});

const row = (position: number, basket: "brand" | "buying" | "informational") => ({ id: `q${position}`, position, text: `Pytanie ${position}`, basket });
const SET = [row(1, "brand"), row(2, "buying"), row(3, "informational")];
const asked = (platform: (typeof PLATFORMS)[number], kind: "trial" | "point_zero" | "cycle") => questionsFor(platform, kind, SET).map(({ position, repetition }) => `${position}-${repetition}`);

it("[W5b] [F9.1] buying questions are asked three times, those about the firm too at point zero, the others once", () => {
  for (const platform of ["chatgpt", "gemini", "claude", "perplexity", "google_overview", "google_ai_mode"] as const) {
    expect(asked(platform, "trial")).toEqual(["1-1", "2-1", "3-1", "2-2", "2-3"]);
    expect(asked(platform, "cycle")).toEqual(asked(platform, "trial"));
    expect(asked(platform, "point_zero")).toEqual(["1-1", "2-1", "3-1", "1-2", "2-2", "1-3", "2-3"]);
  }
});

it("[W5a] memory is asked about the firm only, with the search off, in at most 500 characters", () => {
  // Perplexity always searches, so three models of four can be asked what they remember.
  expect(PLATFORMS.filter((one) => ASKING[one].memory)).toEqual(["chatgpt_memory", "gemini_memory", "claude_memory"]);
  expect(asked("chatgpt_memory", "trial")).toEqual(["1-1"]);
  expect(asked("claude_memory", "point_zero")).toEqual(["1-1", "1-2", "1-3"]);
  const plan = { platform: "claude_memory", state: "ready", reason: null, model: "claude-example", locationCode: null, country: null, city: null, language: "pl" } as const;
  for (const platform of PLATFORMS.filter((one) => ASKING[one].memory)) expect(ASKING[platform].question("Co to za firma?", plan, 1).params).toEqual({ user_prompt: "Co to za firma?", model_name: "claude-example", max_output_tokens: 4096, web_search: false });
  const { endpoint, params } = ASKING.claude_memory.question("x".repeat(501), plan, 1);
  expect(ENDPOINTS[endpoint].params.safeParse(params).success).toBe(false);
});

it("[W5a] the newest model of the line is chosen from the provider's list, by its number and not by its text", () => {
  const models = (names: string[]) => names.map((model_name) => ({ model_name }));
  expect(newest("chatgpt", models(["gpt-5.9", "gpt-5.10", "gpt-5.10-mini", "gpt-4o"]))).toBe("gpt-5.10");
  expect(newest("claude", models(["claude-sonnet-4-5", "claude-sonnet-5", "claude-opus-9", "claude-sonnet-4-5-20250929"]))).toBe("claude-sonnet-5");
  expect(newest("gemini", models(["gemini-3.1-flash", "gemini-3.2-flash-lite", "gemini-9-pro"]))).toBe("gemini-3.1-flash");
  expect(newest("perplexity", models(["sonar-pro", "sonar"]))).toBe("sonar");
  expect(newest("gemini", [])).toBeNull();
});

it("[W5.G] names every question without a usable record and why; a broken answer is missing, not absent", () => {
  const record = (questionId: string, repetition: number, state: "valid" | "none" | "error", attempt = 1, reason: string | null = null) => ({ platform: "chatgpt" as const, questionId, repetition, attempt, state, reason });
  const given = [record("q1", 1, "error", 1, "empty"), record("q1", 1, "valid", 2), record("q2", 1, "none"), record("q2", 2, "error", 1, "cut_off"), record("q2", 2, "error", 2, "sign_in"), record("q3", 1, "valid")];
  const { missing, ...counted } = coverageOf("chatgpt", "trial", SET, [...given, { ...given[1], platform: "gemini", questionId: "q2", repetition: 3 }]);
  expect(counted).toEqual({ platform: "chatgpt", asked: 5, valid: 2, none: ["q2"] });
  expect(missing.map(({ position, repetition, reason }) => [position, repetition, reason])).toEqual([[2, 2, "sign_in"], [2, 3, null]]);
  // A second attempt counts once, an answer that is missing stays asked, and a platform that is not asked owes nothing.
  expect(collectedOf([{ ...counted, plan: { state: "ready" } }, { ...coverageOf("gemini", "trial", SET, []), plan: { state: "not_asked" } }])).toEqual({ total: 5, collected: 3 });
});
