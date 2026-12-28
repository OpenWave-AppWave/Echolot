import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { accountEvent, BUSINESS_TYPES, RUN_EVENT_TYPES, RUN_KINDS, SOURCE_KINDS } from "@/platform/db/schema";
import { KNOWN_CODES, meaningOf } from "@/platform/providers/dataforseo/codes";
import { BING_FIGURES, COPILOT_FIGURES } from "@/features/bing/metrics";
import { BOT_FIGURES } from "@/features/bot-logs/metrics";
import { TRAFFIC_FIGURES } from "@/features/google/metrics";
import { MAPS_FIGURES, POSITION_FIGURES } from "@/features/search/metrics";
import { METRICS } from "@/lib/metrics";
import en from "../../messages/en.json";
import pl from "../../messages/pl.json";

const leaves = (value: object, path = ""): [string, string][] => Object.entries(value).flatMap(([key, v]) => (typeof v === "string" ? [[path + key, v]] : leaves(v, `${path}${key}.`)));
const holes = (text: string) => [...new Set(text.match(/\{\w+|<\w+>/g))].sort();

it("both languages have the same texts with the same values in them", () => {
  const [a, b] = [new Map(leaves(en)), new Map(leaves(pl))];
  expect([...a.keys()].sort()).toEqual([...b.keys()].sort());
  for (const [key, text] of a) expect(holes(b.get(key)!), key).toEqual(holes(text));
});

it("every kind of event and every error an action can give has a text", () => {
  for (const type of accountEvent.type.enumValues) expect(en.team.events.types, type).toHaveProperty(type);
  const sources = globSync("src/{features,platform}/**/*.ts", { exclude: ["**/*.test.ts"] }).map((file) => readFileSync(file, "utf8")).join("\n");
  const codes = new Set([...sources.matchAll(/ok: false, error: "(\w+)"/g)].map((m) => m[1]));
  // Shown with their reason or field instead, or only on the command line.
  for (const code of ["connection", "smtp_invalid", "email_taken", "tool_refused"]) codes.delete(code);
  expect(codes.size).toBeGreaterThan(15);
  for (const code of codes) expect(en.errors, code).toHaveProperty(code);
});

it("every kind of run, source, event and business has a text", () => {
  for (const type of RUN_EVENT_TYPES) if (type !== "run_finished") expect(en.runs.events, type).toHaveProperty(type);
  for (const type of BUSINESS_TYPES) expect(en.site.businessTypes, type).toHaveProperty(type);
  for (const kind of RUN_KINDS) expect(en.runs.kinds, kind).toHaveProperty(kind);
  for (const kind of SOURCE_KINDS) expect(en.runs.sources, kind).toHaveProperty(kind);
});

it("[M.1] every figure of the answers is registered with its unit, source and rhythm, and none is counted in two ways", () => {
  const page = readFileSync("src/features/answers/analysis/figures.ts", "utf8");
  const figures = /FIGURES = \[([^\]]+)\]/.exec(page)![1].match(/\w+/g)!;
  expect(figures.length).toBeGreaterThan(8);
  for (const name of [...figures, "domain_answers", "domain_named", "own_found", "answers_noise", "database_mentions", "question_ours", "others_cited", "page_cited", "page_found", "page_in_google"]) expect(METRICS).toHaveProperty(name);
  for (const metric of Object.values(METRICS)) expect(metric).toMatchObject({ unit: expect.any(String), source: expect.any(String), rhythm: expect.any(String) });
});

it("[M.1] every figure of the traffic page is registered", () => {
  for (const name of TRAFFIC_FIGURES) expect(METRICS).toHaveProperty(name);
  const screens = ["traffic", "before"].map((file) => readFileSync(`src/features/google/ui/${file}.tsx`, "utf8")).join("");
  // Every figure that is drawn says which one it is, so that it can be asked what it means.
  expect(screens.match(/<Count /g)!.length).toBe(screens.match(/<Count metric="/g)!.length);
});

it("[M.1] what waits to be submitted, the quota and the size of a sitemap in Bing are registered", () => {
  for (const name of ["addresses_waiting", "bing_submission_quota", "bing_sitemap_addresses"]) expect(METRICS).toHaveProperty(name);
});

it("[M.1] every figure of the logs is registered and opens its sheet, and every reason a file is not read is said in words", () => {
  for (const name of BOT_FIGURES) expect(METRICS).toHaveProperty(name);
  const screen = readFileSync("src/features/bot-logs/ui/bot-traffic.tsx", "utf8");
  // The large figure of the first view opens its sheet there; every other one of the week does in its row.
  const isLargeOpen = screen.includes("<NumberLink metric={LARGE}");
  const [week, other] = ["WEEK_FIGURES.filter((name) => name !== LARGE)", "OTHER_FIGURES"].map((list) => screen.includes(`${list}.map(`));
  expect([week && isLargeOpen, other, screen.includes('open("bot_pages")'), screen.includes('open("bot_requests")')]).toEqual([true, true, true, true]);
  const sources = ["read-file", "send"].map((file) => readFileSync(`src/features/bot-logs/${file}.ts`, "utf8")).join("\n");
  for (const [, type] of sources.matchAll(/(?:type Problem = |readonly code: )((?:"\w+"(?: \| )?)+)/g)) for (const [, code] of type.matchAll(/"(\w+)"/g)) expect(en.botLogs.upload.problems, code).toHaveProperty(code);
});

it("[M.1] every figure of Bing and of the files of its report is registered", () => {
  for (const name of [...BING_FIGURES, ...COPILOT_FIGURES]) expect(METRICS).toHaveProperty(name);
});

it("[M.1] every figure of the Google tab is registered, and every reason of a gap is said in words", () => {
  for (const name of [...POSITION_FIGURES, ...MAPS_FIGURES, "topic_in_google", "phrases_by_range", "maps_by_range"]) expect(METRICS).toHaveProperty(name);
  for (const code of ["cut_short", "partial", "empty", "not_understood", "not_in_time", "no_phrases", "no_place", "no_listing", "wrong_place"]) expect(en.runs.reasons).toHaveProperty(code);
});

it("[M.3] every unit and source a figure can have is said in words", () => {
  for (const { unit, source } of Object.values(METRICS)) {
    expect(en.figure.units, unit).toHaveProperty(unit);
    expect(en.figure.sources, source).toHaveProperty(source);
  }
});

it("every reason a provider or a step can give has a text", () => {
  const sources = globSync("src/{platform/{providers,runs},features/sites/recognition}/**/*.ts", { exclude: ["**/*.test.ts"] }).map((file) => readFileSync(file, "utf8")).join("\n");
  const codes = new Set(KNOWN_CODES.map((status) => meaningOf(status)).filter(({ meaning }) => !["done", "queued", "empty", "partial"].includes(meaning)).map(({ code }) => code));
  for (const [, code] of sources.matchAll(/(?:StepError\("\w+", |stop\(|state: "(?:failed|lost|wrong_place|unknown)", code: )"(\w+)"/g)) codes.add(code);
  // What a visit to a website ends with, and what is wrong with a page.
  for (const file of ["src/platform/net/read-website.ts", "src/lib/html.ts"]) for (const [, code] of readFileSync(file, "utf8").matchAll(/"((?:website|certificate|reader|page|redirect|host|address)_\w+)"/g)) codes.add(code);
  // What the reading of a model's answer gives, and what the screen of the tools adds.
  for (const [, code] of readFileSync("src/platform/providers/openrouter/verdict.ts", "utf8").matchAll(/(?:(?:pause|wait|end|failed)\(|_key_limit: |_budget: |_credits: |code: )"(\w+)"/g)) codes.add(code);
  for (const [, code] of readFileSync("src/features/accounts/tools.ts", "utf8").matchAll(/refused\((?:listed \? )?"(\w+)"(?: : "(\w+)")?/g)) codes.add(code);
  for (const code of ["models_unreadable", "outcome_unknown", "wrong_place", "place_unconfirmed", "question_changed", "no_answer", "not_understood", "too_large"]) codes.add(code);
  expect(codes.size).toBeGreaterThan(25);
  for (const code of codes) expect(en.runs.reasons, code).toHaveProperty(code);
});

it("every figure has a name and a meaning, and nothing else has", () => {
  expect(Object.keys(en.metrics).sort()).toEqual(Object.keys(METRICS).sort());
  for (const metric of Object.values(en.metrics)) expect(Object.keys(metric).sort()).toEqual(["name", "what"]);
});

it("every text a file asks for by its name exists", () => {
  // A file may ask from inside a part of the texts, so the end of a name is enough.
  const texts = leaves(en).map(([key]) => `.${key}`);
  const missing = globSync("src/**/*.tsx", { exclude: ["**/*.test.tsx"] }).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/(?<![\w.])t(?:\.rich|\.markup)?\("([\w.]+)"/g)].flatMap(([, key]) => (texts.some((one) => one.endsWith(`.${key}`)) ? [] : [`${file}: ${key}`])));
  expect(missing).toEqual([]);
});
