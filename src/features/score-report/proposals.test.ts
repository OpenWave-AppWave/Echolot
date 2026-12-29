import { describe, expect, it } from "vitest";
import type { AnswerNow, Report } from "@/features/answers/server";
import type { SourceType } from "@/platform/db/answer-kinds";
import { SYMPTOM_CODES } from "./matters";
import { causeOf, fateOf, type Finding, matched, type Now, placeOf, type Proposal, proposalsOf, serviceOf, type Site, type StoredTask, type Symptom, symptomsOf } from "./proposals";
import type { RivalReason } from "./rivals";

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
type Given = Partial<Pick<AnswerNow, "basket" | "basis" | "platform" | "questionId">> & { standing?: AnswerNow["outcome"]["standing"]; urls?: string[]; found?: boolean; said?: { verdict: "stale" | "invented" | "correct" | "collision"; value?: string; known?: string; priceOf?: "firm" | "market" }[] };
const answer = ({ standing = "ours", urls = [], found: isFound = false, said = [], ...more }: Given = {}) => ({
  // Each one of another question and another platform than the one before.
  id: `answer ${next}`, questionId: `question ${next}`, basket: "buying", basis: "searched", platform: next++ % 2 ? "chatgpt" : "gemini", answeredAt: AT, ...more,
  outcome: { standing, cited: urls.some((url) => url.includes("example.com")), found: isFound },
  sources: urls.map((url) => ({ url, host: new URL(url).host, cited: true })),
  statements: said.map(({ verdict, value = "200 zł", known, priceOf }) => ({ verdict, value, priceOf: priceOf ?? null, known: known ? { subject: null, value: known } : null })),
}) as unknown as AnswerNow;
const times = (count: number, given: Given) => Array.from({ length: count }, () => answer(given));
const us = { own: [{ host: "example.com", basePath: "" }] } as Report["us"];
const TYPES = new Map<string, SourceType | null>([["mapa.example.pl", "listing"], ["cennik.example.pl", "price_page"], ["ranking.example.pl", "ranking"], ["dziwny.example.pl", null], ["katalog.example.pl", "directory"]]);
const shown = (answers: AnswerNow[], botsKeptOut: boolean | null = false) => Object.fromEntries(symptomsOf({ us, answers }, TYPES, botsKeptOut).map((one) => [one.code, one])) as Record<(typeof SYMPTOM_CODES)[number], Symptom>;
const taskOf = (symptom: Symptom) => proposalsOf({ findings: [], symptoms: [symptom], topics: [] }, SITE)[0];

describe("[F9.re] the eight signs in the answers", () => {
  it("old facts: index the pages again", () => {
    const { facts_old } = shown([...times(2, { basket: "brand", said: [{ verdict: "stale", value: "150 zł", known: "200 zł" }] }), answer({ said: [{ verdict: "correct" }] }), answer()]);
    expect(facts_old).toMatchObject({ state: "present", hits: 2, of: 3, stage: 1, details: { wrong: ["150 zł / 200 zł"] } });
    expect(taskOf(facts_old)).toMatchObject({ matter: "reindex", place: "", stage: 1, phase: "F8", reasons: [{ details: { hits: 2, of: 3 } }] });
  });
  it("invented facts: outside the website, so at no stage; a price of the market is not ours", () => {
    const { facts_invented } = shown([...times(2, { said: [{ verdict: "invented" }] }), answer({ said: [{ verdict: "invented", priceOf: "market" }] })]);
    expect(facts_invented).toMatchObject({ state: "present", hits: 2, of: 3, stage: null });
    expect(taskOf(facts_invented)).toMatchObject({ matter: "facts_outside", stage: null, area: "off_site" });
  });
  it.each([["absent_listings", "https://mapa.example.pl/1", "listing_fields"], ["absent_prices", "https://cennik.example.pl/1", "price_page"], ["absent_rankings", "https://katalog.example.pl/1", "cited_sources"]] as const)("%s: the firm is absent and the answers rest on such pages", (code, url, matter) => {
    const symptom = shown([...times(3, { standing: "absent", urls: [url] }), ...times(5, { standing: "absent" }), ...times(4, {})])[code];
    expect(symptom).toMatchObject({ state: "present", hits: 3, of: 8, stage: 2, details: { hosts: [new URL(url).host] } });
    expect(taskOf(symptom)).toMatchObject({ matter, stage: 2 });
    // The firm stands in most answers; or two answers, which is no habit.
    expect(shown([...times(3, { standing: "absent", urls: [url] }), ...times(4, {})])[code]).toMatchObject({ state: "absent", hits: 3, of: 7 });
    expect(shown([...times(2, { standing: "absent", urls: [url] }), ...times(2, { standing: "absent" })])[code].state).toBe("absent");
    expect(shown(times(5, {}))[code]).toMatchObject({ state: "absent", of: 5 });
  });
  it("a source of no known kind leaves the three open", () => expect(shown(times(4, { standing: "absent", urls: ["https://nowy.example.pl/"] })).absent_prices.state).toBe("unknown"));
  it("a source somebody looked at and could not name leaves nothing open, and neither does the website itself", () => {
    for (const url of ["https://dziwny.example.pl/", "https://www.example.com/oferta"]) expect(shown(times(4, { standing: "absent", urls: [url] })).absent_prices.state, url).toBe("absent");
  });
  it("too few answers say nothing: not that a sign is there, and not that it is gone", () => {
    const none = shown([answer({ basis: "memory" }), answer({ basket: "informational", standing: "absent" })]);
    expect(Object.values(none).filter(({ of: among }) => !among).map(({ state }) => state)).toEqual(Array(7).fill("unknown"));
    const few = shown([answer({ standing: "absent", urls: ["https://ranking.example.pl/1"] }), answer({ urls: ["https://example.com/oferta"] })], true);
    expect((["absent_listings", "absent_prices", "absent_rankings", "only_home_cited", "bots_absent"] as const).map((code) => few[code].state)).toEqual(Array(5).fill("unknown"));
  });
  it.each<[keyof ReturnType<typeof shown>, Given]>([
    ["facts_old", { said: [{ verdict: "stale" }] }], ["facts_invented", { said: [{ verdict: "invented" }] }], ["firm_confused", { standing: "collision" }],
    ["absent_listings", { standing: "absent", urls: ["https://mapa.example.pl/1"] }], ["absent_prices", { standing: "absent", urls: ["https://cennik.example.pl/1"] }], ["absent_rankings", { standing: "absent", urls: ["https://ranking.example.pl/1"] }],
    ["only_home_cited", { urls: ["https://example.com/"] }], ["bots_absent", { standing: "absent" }],
  ])("%s: one question asked again, or one platform, is not a sign yet", (code, given) => {
    expect(shown(times(4, given), true)[code].state).toBe("present");
    expect(shown(times(4, { ...given, questionId: "the same" }), true)[code].state).toBe("unknown");
    expect(shown(times(4, { ...given, platform: "gemini" }), true)[code].state).toBe("unknown");
  });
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
    const { firm_confused } = shown([...times(2, { standing: "collision" }), answer(), answer({ standing: "absent" })]);
    expect(firm_confused).toMatchObject({ state: "present", hits: 2, of: 3, stage: 2 });
    expect(taskOf(firm_confused).matter).toBe("name_confused");
  });
  it("counts no answer from memory, and says absent only when every answer was read", () => {
    expect(Object.values(shown([answer({ basis: "memory", said: [{ verdict: "stale" }] })])).every(({ state, of: among }) => state === "unknown" && among === 0)).toBe(true);
    const right = { said: [{ verdict: "correct" as const }] };
    expect(shown([answer(right), answer({ standing: "unread" })]).facts_old.state).toBe("unknown");
    // One answer says as little about a sign that is gone as about one that is there.
    expect(shown([answer(right)]).facts_old.state).toBe("unknown");
    expect(shown(times(2, right)).facts_old.state).toBe("absent");
    expect(symptomsOf({ us, answers: [] }, TYPES, false).map(({ code }) => code)).toEqual([...SYMPTOM_CODES]);
  });
});

it("[T.3] a question that no page answers is a task of its topic", () => {
  const topic = { id: "topic-1", question: "Ile kosztuje naprawa?", state: "no" as const, missing: "cena", demand: 90, vacant: { hits: 2, of: 3 }, at: AT };
  expect(proposalsOf({ findings: [], symptoms: [], topics: [topic, { ...topic, id: "b", state: "yes" }, { ...topic, id: "c", state: null }] }, SITE)).toMatchObject([{ matter: "answer_question", place: "topic-1", topicId: "topic-1", stage: 5, reasons: [{ details: { demand: 90, vacant: { hits: 2, of: 3 } } }] }]);
});

// The life of a task

const stored = ({ matter, place, reasons }: Proposal, more: Partial<StoredTask> = {}): StoredTask => ({ id: "task-1", matter, place, reasons, state: "open", doneAt: null, ...more });
const now = (more: Partial<Now> = {}): Now => ({ checks: [], topics: new Map(), symptoms: [], isRegisterRead: false, areReviewsRead: false, bing: new Map(), proposals: [], aside: { topics: new Set(), answers: new Set() }, isCorrection: false, ...more });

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
    const fate = (state?: "good" | "note" | "unknown" | "wrong") => fateOf(stored(task), null, now({ checks: state ? [{ code: "no_https", state }] : [] }));
    expect([fate("good"), fate("note"), fate("unknown"), fate("wrong"), fate()]).toEqual(["gone", "gone", "kept", "kept", "kept"]);
    expect(fateOf(stored(task), task, now())).toBe("seen");
  });
  it("a page task stays while its check is wrong on another page: nobody said that this one was judged", () => {
    const [task] = of(found("noindex", { routes: ["/oferta"] }));
    const fate = (state: "wrong" | "maybe" | "good" | "note") => fateOf(stored(task), null, now({ checks: [{ code: "noindex", state }] }));
    expect([fate("wrong"), fate("maybe"), fate("good"), fate("note")]).toEqual(["kept", "kept", "gone", "gone"]);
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
    const symptom = shown(times(2, { said: [{ verdict: "stale" }] })).facts_old;
    expect((["absent", "unknown"] as const).map((state) => fateOf(stored(taskOf(symptom)), null, now({ symptoms: [{ ...symptom, state }] })))).toEqual(["gone", "kept"]);
  });
  it("leaves only when each of its reasons is gone", () => {
    const [task] = of(inData, inRegister);
    const checks = [{ code: "price_in_data", state: "good" as const }];
    expect([fateOf(stored(task), null, now({ checks })), fateOf(stored(task), null, now({ checks, isRegisterRead: true }))]).toEqual(["kept", "gone"]);
  });
});

describe("[U.2] a task that rested on a wrong reading", () => {
  type Check = Now["checks"][number];
  const task = (code: string, details: Record<string, unknown> = {}) => stored(of(found(code, details))[0]);
  const fate = (of: StoredTask, check: Check | null, more: Partial<Now> = {}) => fateOf(of, null, now({ checks: check ? [check] : [], ...more }));
  const unread: Check = { code: "google_missing", state: "unknown", details: { misread: 1 } };
  const corrected = { isCorrection: true };

  it("leaves with its own word when the recount finds its reading was not whole, and only then", () => {
    expect(fate(task("google_missing"), unread, corrected)).toBe("withdrawn");
    expect(fate(task("google_missing"), unread)).toBe("kept");
    // Only one reading where two are needed is not a wrong one.
    expect(fate(task("google_missing"), { code: "google_missing", state: "unknown", details: {} }, corrected)).toBe("kept");
    expect((["wrong", "maybe"] as const).map((state) => fate(task("google_missing"), { ...unread, state }, corrected))).toEqual(["kept", "kept"]);
    expect(fate(task("google_missing"), null, corrected)).toBe("kept");
    // Gone the ordinary way, it is not called wrong.
    expect(fate(task("google_missing"), { code: "google_missing", state: "good" }, corrected)).toBe("gone");
  });
  it("leaves when a reading of the same days shows the opposite, and not for what was seen later", () => {
    const seen = (more: Record<string, unknown>): Check => ({ code: "google_missing", state: "unknown", details: { contradicted: ["x"], ...more } });
    expect(fate(task("google_missing"), seen({ misread: 1 }))).toBe("withdrawn");
    // A bot that was served the page days later says nothing against what was read then.
    const later: Check = { code: "noindex", state: "unknown", details: { contradicted: ["x"] } };
    expect([fate(task("noindex", { routes: ["/oferta"] }), later), fate(task("noindex", { routes: ["/oferta"] }), later, corrected)]).toEqual(["kept", "kept"]);
    // Nor does Bing showing a page since it said it does not know it: the task leaves the ordinary way.
    const bing = of(found("bing_page_unknown", { routes: ["/oferta"] }, { stage: 1 }))[0];
    expect(fate(stored(bing), null, { bing: new Map([["/oferta", null]]), isCorrection: true })).toBe("gone");
  });
  it("the task to answer reviews leaves once a reading shows nothing that waits, and is stronger with a low one among them", () => {
    const waits = of(found("reviews_unanswered_low", { waiting: 4, low: 1 }, { stage: 2 }))[0];
    expect(waits).toMatchObject({ matter: "review_reply", place: "", impact: 3 });
    expect(of(found("reviews_unanswered", { waiting: 3, low: 0 }, { stage: 2 }))[0]).toMatchObject({ matter: "review_reply", place: "", impact: 2 });
    expect([fate(stored(waits), null, { areReviewsRead: true }), fate(stored(waits), null)]).toEqual(["gone", "kept"]);
  });
  it("a price of the answers leaves only when both its values are one price, another fact only when it was not read", () => {
    const answer = (wrong: string, types = "price") => stored(of(found("no_https"))[0], { matter: "price_truth", place: "Naprawa", reasons: [{ code: "answer_from_page", stage: 4, details: { wrong: [wrong], types: [types] }, evidence: "confirmed", tool: "read_website", measuredAt: AT.toISOString(), rawResponseId: null }] });
    const good: Check = { code: "answer_from_page", state: "good" };
    expect(fate(answer("2–15 tys. zł / 2 000-15 000 zł"), good, corrected)).toBe("withdrawn");
    expect([fate(answer("200 zł / 250 zł"), good, corrected), fate(answer("600 100 200 / 600 100 300", "phone"), good, corrected)]).toEqual(["gone", "gone"]);
    expect(fate(answer("200 zł / 250 zł"), { ...good, state: "wrong" }, corrected)).toBe("kept");
  });
  it("a price the register held against itself leaves when both spellings are one, and says so", () => {
    const sides = (code: string, ...values: string[]) => stored(of(found(code, { subject: "naprawa", sides: values.map((value, i) => ({ factId: `${i}`, value, address: `/${i}` })) }))[0]);
    const one = [sides("price_differs", "od 600 do 1,4 tys. zł", "600-1400 zł"), sides("data_price_differs", "2k-15k PLN", "2000 PLN")];
    const two = [sides("price_differs", "200 zł", "250 zł"), sides("data_price_differs", "2k-15k PLN", "4000 PLN")];
    const read = { isRegisterRead: true, isCorrection: true };
    expect(one.map((task) => fate(task, null, read))).toEqual(["withdrawn", "withdrawn"]);
    expect(two.map((task) => fate(task, null, read))).toEqual(["gone", "gone"]);
    expect(causeOf(one[0], now(read))).toBe("price");
  });
  it("[U.2] a price that the recount no longer finds there leaves, while another price of the same check stays", () => {
    const inData = stored(of(found("price_in_data", { prices: ["/oferta: Naprawa ekspresów: 2000 PLN / 2 - 15 PLN"], services: ["Naprawa ekspresów"], at: ["/oferta"], routes: ["/oferta"] }))[0]);
    const states = (["good", "unknown", "wrong"] as const).map((state) => fate(inData, { code: "price_in_data", state }, corrected));
    expect(states).toEqual(["withdrawn", "withdrawn", "withdrawn"]);
    expect(fate(inData, { code: "price_in_data", state: "good" })).toBe("gone");
    const elements = (all: string[]) => fate(task("page_elements", { elements: all, routes: ["/oferta"] }), { code: "page_elements", state: "good" }, corrected);
    expect([elements(["price"]), elements(["price", "faq"])]).toEqual(["withdrawn", "gone"]);
  });
  it("an old price of the answers that is ours in other words leaves", () => {
    const old = (wrong: string) => fate(stored(of(found("no_https"))[0], { matter: "reindex", place: "", reasons: [{ code: "facts_old", stage: 1, details: { wrong: [wrong] }, evidence: "confirmed", tool: "answers", measuredAt: AT.toISOString(), rawResponseId: null }] }), null, corrected);
    expect([old("2–15 tys. zł / 2 000-15 000 zł"), old("200 zł / 250 zł")]).toEqual(["withdrawn", "kept"]);
  });
  it("[U.3] leaves when its question is set aside, or all the answers it rests on are to such questions and no other shows it", () => {
    const [topic] = proposalsOf({ findings: [], symptoms: [], topics: [{ id: "t", question: "Ile zarabia serwisant?", state: "no", missing: null, demand: null, vacant: null, at: AT }] }, SITE);
    expect(fate(stored(topic), null, { aside: { topics: new Set(["t"]), answers: new Set() } })).toBe("withdrawn");
    expect(fate(stored(topic), null)).toBe("kept");
    const symptom = stored(topic, { matter: "name_confused", place: "", reasons: [{ code: "firm_confused", stage: 2, details: { answers: ["a", "b"] }, evidence: "confirmed", tool: "answers", measuredAt: AT.toISOString(), rawResponseId: null }] });
    const aside = (...answers: string[]) => fate(symptom, null, { aside: { topics: new Set(), answers: new Set(answers) } });
    expect([aside("a", "b"), aside("a")]).toEqual(["withdrawn", "kept"]);
    // Only five answers are kept with a reason: one to a customer's question that still shows it holds the task.
    const still = { code: "firm_confused" as const, stage: 2, state: "unknown" as const, hits: 1, of: 4, details: {}, at: AT };
    expect(fate(symptom, null, { symptoms: [still], aside: { topics: new Set(), answers: new Set(["a", "b"]) } })).toBe("kept");
  });
  it("leaves only when every other reason is gone too, and what a person closed stays", () => {
    const [both] = of(inData, inRegister);
    const good: Check = { code: "price_in_data", state: "good" };
    expect([fate(stored(both), good, corrected), fate(stored(both), good, { ...corrected, isRegisterRead: true })]).toEqual(["kept", "withdrawn"]);
    const closed = [stored(of(found("google_missing"))[0], { state: "done", doneAt: AT }), stored(of(found("google_missing"))[0], { state: "dismissed" })];
    expect(closed.map((one) => fate(one, unread, corrected))).toEqual(["kept", "kept"]);
    expect(fate(stored(of(found("google_missing"))[0], { state: "accepted" }), unread, corrected)).toBe("withdrawn");
  });
});

describe("[J.5] what competitors changed is a reason beside the others", () => {
  const T = { id: "t", question: "Ile kosztuje naprawa?", state: "no" as const, missing: null, demand: null, vacant: null, at: AT };
  const rival = (code: RivalReason["code"], more: Partial<RivalReason> = {}): RivalReason => ({ code, topicId: "t", question: T.question, firmIds: ["a"], firms: 1, at: AT, ...more });
  const listing: Partial<RivalReason> = { topicId: null, question: null, firmIds: [], firms: 3 };
  const prices: Symptom = { code: "absent_prices", stage: 2, state: "present", hits: 3, of: 6, details: {}, at: AT };
  const told = (more: Partial<Parameters<typeof proposalsOf>[0]>) => proposalsOf({ findings: [], symptoms: [], topics: [], ...more }, SITE);
  const short = (tasks: Proposal[]) => tasks.map(({ matter, place, reasons }) => `${matter} ${place}: ${reasons.map(({ code }) => code).join(" ")}`);

  it("joins the task of the question, which keeps its stage and strength, and is one by itself only when there is none", () => {
    const [joined, ...more] = told({ topics: [T], rivals: [rival("rival_text"), rival("rival_term")] });
    expect(more).toEqual([]);
    expect(joined).toMatchObject({ matter: "answer_question", place: "t", topicId: "t", stage: 5, strength: "medium", impact: 2 });
    expect(joined.reasons.map(({ code }) => code)).toEqual(["question_unanswered", "rival_text", "rival_term"]);
    expect(told({ rivals: [rival("rival_term")] })).toMatchObject([{ matter: "answer_question", place: "t", stage: 5, strength: "cheap" }]);
    expect(short(told({ findings: [found("reviews_below_median", {}, { stage: 2, strength: "strong" })], rivals: [rival("rivals_reviews_faster", listing)] }))).toEqual(["reviews : reviews_below_median rivals_reviews_faster"]);
  });
  it("a price goes to the task for a page with prices where there is one, once for all questions", () => {
    const rivals = [rival("rival_price"), rival("rival_price", { topicId: "u", question: "Ile kosztuje przegląd?", firmIds: ["b"] }), rival("rival_text")];
    const tasks = told({ symptoms: [prices], rivals });
    expect(short(tasks)).toEqual(["price_page : absent_prices rival_price", "answer_question t: rival_text"]);
    expect(tasks[0].reasons[1].details).toEqual({ topicIds: ["t", "u"], questions: ["Ile kosztuje naprawa?", "Ile kosztuje przegląd?"], firmIds: ["a", "b"], firms: 2 });
    expect(short(told({ symptoms: [{ ...prices, state: "unknown" }], rivals: rivals.slice(0, 1) }))).toEqual(["answer_question t: rival_price"]);
  });
  it("leaves once it is not proposed any more, says so when the question was set aside, and opens nothing that a person closed", () => {
    const [task] = told({ rivals: [rival("rival_text")] });
    const stored: StoredTask = { ...task, id: "1", state: "open", doneAt: null };
    expect(fateOf(stored, null, now())).toBe("gone");
    expect(fateOf(stored, null, now({ aside: { topics: new Set(["t"]), answers: new Set() } }))).toBe("withdrawn");
    expect(fateOf({ ...stored, state: "dismissed" }, task, now())).toBe("kept");
    // Done: only a change that was found later opens it again.
    expect(fateOf({ ...stored, state: "done", doneAt: LATER }, task, now())).toBe("kept");
  });
});
