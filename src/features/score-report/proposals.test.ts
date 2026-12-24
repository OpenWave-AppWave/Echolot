import { describe, expect, it } from "vitest";
import type { AnswerNow, Report } from "@/features/answers/server";
import type { SourceType } from "@/platform/db/answer-kinds";
import { SYMPTOM_CODES } from "./matters";
import { fateOf, type Finding, matched, type Now, placeOf, type Proposal, proposalsOf, serviceOf, type Site, type StoredTask, type Symptom, symptomsOf } from "./proposals";

const AT = new Date("2026-12-24T10:00:00Z");
const LATER = new Date("2026-12-25T10:00:00Z");
const SITE: Site = { host: "example.com", services: ["Naprawa ekspresów", "Przegląd"], pageIds: new Map([["/oferta", "page-1"]]), at: AT };
const found = (code: string, details: Record<string, unknown> = {}, more: Partial<Finding> = {}): Finding => ({ code, stage: 4, strength: "medium", receiver: "task", details, evidence: "confirmed", tool: "read_website", measuredAt: AT, rawResponseId: "raw", confirmedBy: null, ...more });
const guess = { evidence: "hypothesis", tool: null, measuredAt: null, rawResponseId: null, confirmedBy: "owner_says" } as const;
const of = (...findings: Finding[]) => proposalsOf({ findings, symptoms: [], topics: [] }, SITE);

const inData = found("price_in_data", { prices: ["/oferta: Naprawa ekspresów: 200 PLN / 250 PLN"], services: ["Naprawa ekspresów"], at: ["/oferta"], routes: ["/oferta"] }, { strength: "strong" });
const inFile = found("price_in_file", { prices: ["/oferta.md: 200 PLN / 250 PLN"], at: ["/oferta.md"], sentences: ["Kosztuje 200 zł."], routes: ["/oferta.md"] });
const inAnswer = found("answer_from_page", { wrong: ["200 zł / 250 zł"], services: ["Naprawa ekspresów"], types: ["price"], at: ["/cennik"], routes: ["/cennik"] }, { strength: "strong" });
const inRegister = found("price_differs", { subject: "naprawa ekspresów", sides: [{ factId: "a", value: "200 zł", address: "/oferta" }, { factId: "b", value: "250 zł", address: "/cennik" }] }, { strength: "strong" });

describe("[D.5] one task for one matter in one place", () => {
  it("a wrong price in the data, in an answer and against the register is one task with three reasons, and a file is the fourth", () => {
    const [task, ...more] = of(inData, inAnswer, inRegister);
    expect(more).toEqual([]);
    expect(task).toMatchObject({ matter: "price_truth", place: "Naprawa ekspresów", strength: "strong", impact: 3, isGuess: false });
    expect(task.reasons.map(({ code }) => code)).toEqual(["price_in_data", "answer_from_page", "price_differs"]);
    const all = of(inFile, inData, inAnswer, inRegister);
    expect(all).toHaveLength(1);
    expect(all[0].reasons.map(({ code }) => code)).toEqual(["price_in_data", "answer_from_page", "price_differs", "price_in_file"]);
  });
  it("a price without a service joins the task with the same two amounts before one on the same page", () => {
    const other = found("price_in_data", { prices: ["/oferta: Przegląd: 90 PLN / 100 PLN", "/oferta: Naprawa ekspresów: 200 PLN / 250 PLN"], services: ["Przegląd", "Naprawa ekspresów"], at: ["/oferta", "/oferta"], routes: ["/oferta"] });
    const tasks = of(other, inFile);
    expect(tasks.map(({ place, reasons }) => [place, reasons.length])).toEqual([["Przegląd", 1], ["Naprawa ekspresów", 2]]);
    expect(tasks[0].reasons[0].details).toMatchObject({ prices: ["/oferta: Przegląd: 90 PLN / 100 PLN"], routes: ["/oferta"] });
    // Without anything to join it is a task of its page.
    expect(of(found("price_in_data", { prices: ["/oferta: 90 PLN / 100 PLN"], services: [""], at: ["/oferta"], routes: ["/oferta"] }))).toMatchObject([{ place: "/oferta", pageId: "page-1" }]);
  });
  it("a wrong value that is no price is another matter", () => expect(of(found("answer_from_page", { wrong: ["3 dni / 2 dni"], services: ["Przegląd"], types: ["time"], at: ["/oferta"], routes: ["/oferta"] }))).toMatchObject([{ matter: "facts_agree", place: "Przegląd" }]));
  it("different matters on one page stay different tasks, and one flaw on two pages is two", () => {
    const tasks = of(found("noindex", { routes: ["/oferta", "/cennik"] }), found("title", { routes: ["/oferta"] }));
    expect(tasks.map(({ matter, place }) => `${matter} ${place}`)).toEqual(["noindex /oferta", "noindex /cennik", "title /oferta"]);
    expect(tasks[0]).toMatchObject({ pageId: "page-1", reasons: [{ details: { routes: ["/oferta"] } }] });
  });
  it("each page keeps only what was found on it", () => expect(of(found("page_outline", { routes: ["/a", "/b"], found: ["/a: h1: 0", "/b: main: 2"] })).map(({ reasons }) => reasons[0].details.found)).toEqual([["/a: h1: 0"], ["/b: main: 2"]]));
  it("a reason about the whole website takes in those about its pages", () => {
    const tasks = of(found("noindex", { routes: ["/oferta"] }), found("wp_noindex_everywhere", { routes: [] }));
    expect(tasks).toMatchObject([{ matter: "noindex", place: "", reasons: [{ code: "noindex" }, { code: "wp_noindex_everywhere" }] }]);
  });
  it("an address with its host is the same page as its path", () => {
    expect(["https://www.example.com/oferta/", "https://example.com", "https://example.com/a?b=1", "/oferta", "https://example.pl/x", "https://example.com.example.pl/x"].map((one) => placeOf(one, "example.com"))).toEqual(["/oferta", "/", "/a?b=1", "/oferta", "https://example.pl/x", "https://example.com.example.pl/x"]);
    expect(of(found("page_status", { routes: ["/oferta"] }, { stage: 3 }), found("cited_gone", { routes: ["https://example.com/oferta"] }, { stage: 1 }))).toMatchObject([{ matter: "dead_address", stage: 1, reasons: [{}, {}] }]);
  });
  it("finds the service in a name or in a sentence, the longest first", () => {
    expect(serviceOf("NAPRAWA EKSPRESÓW", SITE.services)).toBe("Naprawa ekspresów");
    expect(serviceOf("Przegląd i naprawa ekspresów od 200 zł", SITE.services)).toBe("Naprawa ekspresów");
    expect(serviceOf("Szkolenie", SITE.services)).toBeNull();
  });
});

it("[W8b] a task has the fields of the method, and is a guess only when all its reasons are", () => {
  const [task] = of(found("contact_differs", {}, { ...guess, stage: 2, strength: "strong" }));
  expect(task).toMatchObject({ stage: 2, strength: "strong", impact: 3, effort: "s", owner: "owner", area: "off_site", phase: "F8", isGuess: true, reasons: [{ evidence: "hypothesis", measuredAt: AT.toISOString(), details: { settledBy: "owner_says" } }] });
  expect(of(found("contact_differs", {}, guess), found("contact_spelling", {}, { strength: "cheap" }))).toMatchObject([{ isGuess: false, impact: 1, strength: "medium" }]);
});
it("[Q.6] [D.4] what is noted, goes to another feature or needs access never becomes a task", () => {
  expect(of(found("llms"), found("markdown"), found("meta_guidance"), found("phrase_gap", {}, { receiver: "input" }), found("bing_current", {}, { receiver: "report", evidence: "needs_access" }))).toEqual([]);
  expect(() => of(found("nobody_knows"))).toThrow("nobody_knows");
});

// What the answers show

let next = 0;
type Given = Partial<Pick<AnswerNow, "basket" | "basis" | "platform">> & { standing?: AnswerNow["outcome"]["standing"]; urls?: string[]; found?: boolean; said?: { verdict: "stale" | "invented" | "correct" | "collision"; value?: string; known?: string; priceOf?: "firm" | "market" }[] };
const answer = ({ standing = "ours", urls = [], found: isFound = false, said = [], ...more }: Given = {}) => ({
  id: `answer ${next++}`, basket: "buying", basis: "searched", platform: "chatgpt", answeredAt: AT, ...more,
  outcome: { standing, cited: urls.some((url) => url.includes("example.com")), found: isFound },
  sources: urls.map((url) => ({ url, host: new URL(url).host, cited: true })),
  statements: said.map(({ verdict, value = "200 zł", known, priceOf }) => ({ verdict, value, priceOf: priceOf ?? null, known: known ? { subject: null, value: known } : null })),
}) as unknown as AnswerNow;
const times = (count: number, given: Given) => Array.from({ length: count }, () => answer(given));
const us = { own: [{ host: "example.com", basePath: "" }] } as Report["us"];
const TYPES = new Map<string, SourceType>([["mapa.example.pl", "listing"], ["cennik.example.pl", "price_page"], ["ranking.example.pl", "ranking"], ["katalog.example.pl", "directory"]]);
const shown = (answers: AnswerNow[], botsKeptOut: boolean | null = false) => Object.fromEntries(symptomsOf({ us, answers }, TYPES, botsKeptOut).map((one) => [one.code, one])) as Record<(typeof SYMPTOM_CODES)[number], Symptom>;
const taskOf = (symptom: Symptom) => proposalsOf({ findings: [], symptoms: [symptom], topics: [] }, SITE)[0];

describe("[F9.re] the eight signs in the answers", () => {
  it("old facts: index the pages again", () => {
    const { facts_old } = shown([answer({ basket: "brand", said: [{ verdict: "stale", value: "150 zł", known: "200 zł" }] }), answer({ said: [{ verdict: "correct" }] }), answer()]);
    expect(facts_old).toMatchObject({ state: "present", hits: 1, of: 2, stage: 1, details: { wrong: ["150 zł / 200 zł"] } });
    expect(taskOf(facts_old)).toMatchObject({ matter: "reindex", place: "", stage: 1, phase: "F8", reasons: [{ details: { hits: 1, of: 2 } }] });
  });
  it("invented facts: outside the website, so at no stage; a price of the market is not ours", () => {
    const { facts_invented } = shown([answer({ said: [{ verdict: "invented" }] }), answer({ said: [{ verdict: "invented", priceOf: "market" }] })]);
    expect(facts_invented).toMatchObject({ state: "present", hits: 1, of: 2, stage: null });
    expect(taskOf(facts_invented)).toMatchObject({ matter: "facts_outside", stage: null, area: "off_site" });
  });
  it.each([["absent_listings", "https://mapa.example.pl/1", "listing_fields"], ["absent_prices", "https://cennik.example.pl/1", "price_page"], ["absent_rankings", "https://katalog.example.pl/1", "cited_sources"]] as const)("%s: the firm is absent and the answers rest on such pages", (code, url, matter) => {
    const symptom = shown([...times(3, { standing: "absent", urls: [url] }), ...times(5, { standing: "absent" }), ...times(4, {})])[code];
    expect(symptom).toMatchObject({ state: "present", hits: 3, of: 8, stage: 2, details: { hosts: [new URL(url).host] } });
    expect(taskOf(symptom)).toMatchObject({ matter, stage: 2 });
    // The firm stands in most answers; or two answers, which is no habit.
    expect(shown([...times(3, { standing: "absent", urls: [url] }), ...times(4, {})])[code].state).toBe("absent");
    expect(shown([...times(2, { standing: "absent", urls: [url] }), ...times(2, { standing: "absent" })])[code].state).toBe("absent");
  });
  it("a source of no known kind leaves the three open", () => expect(shown(times(4, { standing: "absent", urls: ["https://nowy.example.pl/"] })).absent_prices.state).toBe("unknown"));
  it("only the home page is cited: stronger pages of the offer", () => {
    expect(shown(times(3, { urls: ["https://www.example.com/?utm_source=chatgpt.com"] })).only_home_cited).toMatchObject({ state: "present", hits: 3, of: 3, stage: 4 });
    expect(shown([...times(3, { urls: ["https://example.com/"] }), answer({ urls: ["https://example.com/oferta"] })]).only_home_cited).toMatchObject({ state: "absent", hits: 3, of: 4 });
    expect(shown(times(2, { urls: ["https://example.com/"] })).only_home_cited.state).toBe("unknown");
  });
  it("bots do not come: only next to a bot that was refused", () => {
    const answers = times(3, { standing: "absent" });
    expect(shown(answers, true).bots_absent).toMatchObject({ state: "present", hits: 3, of: 3, stage: 3 });
    expect([shown(answers, false), shown(answers, null), shown([...answers, answer({ found: true })], true)].map(({ bots_absent }) => bots_absent.state)).toEqual(["absent", "unknown", "absent"]);
  });
  it("the firm is taken for another one", () => {
    const { firm_confused } = shown([answer({ standing: "collision" }), answer(), answer({ standing: "absent" })]);
    expect(firm_confused).toMatchObject({ state: "present", hits: 1, of: 2, stage: 2 });
    expect(taskOf(firm_confused).matter).toBe("name_confused");
  });
  it("counts no answer from memory, and says absent only when every answer was read", () => {
    expect(Object.values(shown([answer({ basis: "memory", said: [{ verdict: "stale" }] })])).every(({ state, of: among }) => state === "unknown" && among === 0)).toBe(true);
    expect(shown([answer(), answer({ standing: "unread" })]).facts_old.state).toBe("unknown");
    expect(shown([answer()]).facts_old.state).toBe("absent");
    expect(symptomsOf({ us, answers: [] }, TYPES, false).map(({ code }) => code)).toEqual([...SYMPTOM_CODES]);
  });
});

it("[T.3] a question that no page answers is a task of its topic", () => {
  const topic = { id: "topic-1", question: "Ile kosztuje naprawa?", state: "no" as const, missing: "cena", demand: 90, vacant: { hits: 2, of: 3 }, at: AT };
  expect(proposalsOf({ findings: [], symptoms: [], topics: [topic, { ...topic, id: "b", state: "yes" }, { ...topic, id: "c", state: null }] }, SITE)).toMatchObject([{ matter: "answer_question", place: "topic-1", topicId: "topic-1", stage: 5, reasons: [{ details: { demand: 90, vacant: { hits: 2, of: 3 } } }] }]);
});

// The life of a task

const stored = ({ matter, place, reasons }: Proposal, more: Partial<StoredTask> = {}): StoredTask => ({ id: "task-1", matter, place, reasons, state: "open", doneAt: null, ...more });
const now = (more: Partial<Now> = {}): Now => ({ checks: [], pagesRead: new Set(), topics: new Map(), symptoms: [], isRegisterRead: false, proposals: [], host: "example.com", ...more });

describe("[D.5] a task between two runs", () => {
  it("a dismissed price stays dismissed when its service becomes known, and its row takes the service", () => {
    const [before] = of(found("price_in_data", { prices: ["/oferta: 200 PLN / 250 PLN"], services: [""], at: ["/oferta"], routes: ["/oferta"] }));
    const dismissed = stored(before, { state: "dismissed" });
    const [after] = of(inData);
    expect(matched([dismissed], [after], SITE.services)).toEqual([{ proposal: after, stored: dismissed, place: "Naprawa ekspresów" }]);
    expect(fateOf(dismissed, after, now())).toBe("kept");
    // The other way round the row keeps the service it had.
    expect(matched([stored(after)], [before], SITE.services)[0]).toMatchObject({ stored: { id: "task-1" }, place: "Naprawa ekspresów" });
  });
  it("two services are two tasks, and one row is taken once", () => {
    const [mine] = of(inData);
    expect(matched([stored({ ...mine, place: "Przegląd" })], [mine], SITE.services)[0].stored).toBeNull();
    const [loose] = of(found("price_in_data", { prices: ["/oferta: 1 PLN / 2 PLN"], services: [""], at: ["/oferta"], routes: ["/oferta"] }));
    expect(matched([stored(loose)], [mine, { ...mine, place: "Przegląd" }], SITE.services).map((one) => one.stored?.id ?? null)).toEqual(["task-1", null]);
  });
  it("leaves only when its check was good or a note, and stays with its old date when nobody looked", () => {
    const [task] = of(found("no_https"));
    const fate = (state?: "good" | "note" | "unknown" | "wrong") => fateOf(stored(task), null, now({ checks: state ? [{ code: "no_https", state, routes: [] }] : [] }));
    expect([fate("good"), fate("note"), fate("unknown"), fate("wrong"), fate()]).toEqual(["gone", "gone", "kept", "kept", "kept"]);
    expect(fateOf(stored(task), task, now())).toBe("seen");
  });
  it("a page is free of a flaw that others still have only when this page was read", () => {
    const [task] = of(found("noindex", { routes: ["/oferta"] }));
    const fate = (pagesRead: string[], routes: string[]) => fateOf(stored(task), null, now({ pagesRead: new Set(pagesRead), checks: [{ code: "noindex", state: "wrong", routes }] }));
    expect([fate(["/oferta"], ["/cennik"]), fate([], ["/cennik"]), fate(["/oferta"], ["/oferta"])]).toEqual(["gone", "kept", "kept"]);
  });
  it("leaves when the whole website has taken it in", () => {
    const [page] = of(found("noindex", { routes: ["/oferta"] }));
    expect(fateOf(stored(page), null, now({ proposals: of(found("wp_noindex_everywhere")) }))).toBe("gone");
  });
  it("comes back after it was done only when it was measured since", () => {
    const [task] = of(found("no_https"));
    const [again] = of(found("no_https", {}, { measuredAt: LATER }));
    const done = stored(task, { state: "done", doneAt: new Date("2026-12-24T12:00:00Z") });
    expect([fateOf(done, task, now()), fateOf(done, again, now()), fateOf(done, null, now())]).toEqual(["kept", "reopened", "kept"]);
  });
  it("a question leaves when a page answers it, a sign in the answers when all were read without it", () => {
    const [topic] = proposalsOf({ findings: [], symptoms: [], topics: [{ id: "t", question: "Ile?", state: "no", missing: null, demand: null, vacant: null, at: AT }] }, SITE);
    expect((["yes", "partly", null] as const).map((state) => fateOf(stored(topic), null, now({ topics: new Map([["t", state]]) })))).toEqual(["gone", "kept", "kept"]);
    const symptom = shown([answer({ said: [{ verdict: "stale" }] })]).facts_old;
    expect((["absent", "unknown"] as const).map((state) => fateOf(stored(taskOf(symptom)), null, now({ symptoms: [{ ...symptom, state }] })))).toEqual(["gone", "kept"]);
  });
  it("leaves only when each of its reasons is gone", () => {
    const [task] = of(inData, inRegister);
    const checks = [{ code: "price_in_data", state: "good" as const, routes: [] }];
    expect([fateOf(stored(task), null, now({ checks })), fateOf(stored(task), null, now({ checks, isRegisterRead: true }))]).toEqual(["kept", "gone"]);
  });
});
