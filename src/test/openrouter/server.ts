import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { readBy } from "../websites/websites.ts";

// A fake OpenRouter with invented data. It runs inside a test, or in the service of compose.dev.yaml, so it uses nothing but
// Node.js. Its answers have the shapes of the documentation read on 2026-12-24.

export const FAKE_KEY = "invented-key-1";
export const MODEL = { id: "anthropic/claude-sonnet-5.6", canonical: "anthropic/claude-sonnet-5.6-20261221", reasoning: true, expires: null };
/** Cheap, and five times as dear above 100,000 tokens of input. */
export const CHEAP = { id: "anthropic/claude-haiku-5.5", canonical: "anthropic/claude-haiku-5.5-20261201", reasoning: true, expires: null };
export const SMALL = { id: "example/reader-small", canonical: "example/reader-small", reasoning: false, expires: null };

/** One reply to a question. Without any field it is a valid result in the demanded shape. */
export type Reply = {
  /** Instead of 200. */
  status?: number;
  headers?: Record<string, string>;
  /** An error, with its own code; inside a success when `status` is not given. */
  error?: { code: number; metadata?: Record<string, unknown> };
  /** The text of the answer; an object is written as JSON. */
  content?: unknown;
  /** No text at all. */
  empty?: boolean;
  finish?: string;
  refusal?: string;
  model?: string;
  tokensOut?: number;
  /** Without it, what the tokens cost at the prices of the list. Null: the answer does not say. */
  cost?: number | null;
  /** The connection breaks after the request was taken, or it never answers. */
  breaks?: "after" | "silent";
  /** A body that is not JSON, or this many megabytes of it. */
  raw?: string | number;
  slowMs?: number;
};
export type Behaviour = {
  /** For the next questions, one each; then valid results again. */
  replies?: Reply[];
  /** For every question that has no reply of its own. */
  always?: Reply;
  /** For every question of one job. */
  only?: { job: string; reply: Reply };
  /** What is left on the key; null means no limit. */
  left?: number | null;
  /** The status of the free check of the key, its delay, and lists that cannot be read. */
  keyStatus?: number;
  slowKeyMs?: number;
  noLists?: boolean;
  /** Another dated name of the Sonnet model. */
  canonical?: string;
  /** The part of a question up to its last `cache_control` is kept and read again. */
  caches?: boolean;
};
type Schema = { type?: string; properties?: Record<string, Schema>; items?: Schema; enum?: unknown[]; const?: unknown; anyOf?: Schema[] };
type Asked = { model: string; messages: { content: string }[]; response_format: { json_schema: { name: string; schema: Schema } } } & Record<string, unknown>;
/** A message is one text or several blocks. */
type Block = { text: string; cache_control?: object };
const blocksOf = (content: string | Block[]): Block[] => (typeof content === "string" ? [{ text: content }] : content);
const textOf = ({ content }: { content: string | Block[] }) => blocksOf(content).map(({ text }) => text).join("\n");

/** The data of a question: the JSON between each pair of marks, put together. */
function inputIn<T>(input: string): T {
  const marked = [...input.matchAll(/<data-(\S+)>\n([^]*?)\n<\/data-\1>/g)].map(([, , text]) => text);
  return Object.assign({}, ...(marked.length ? marked : [input]).map((text) => JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as object)) as T;
}

/** The smallest value of the demanded shape. */
function sample(schema: Schema): unknown {
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.anyOf) return sample(schema.anyOf[0]);
  if (schema.type === "object") return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([name, one]) => [name, sample(one)]));
  return { array: [], string: "invented", integer: 1, number: 1, boolean: true }[schema.type ?? ""] ?? null;
}

/** Questions worded from the sources, among them what no source allows: the firm in a buying question, a price of its own, a source that is not there. */
function wordQuestions(input: string) {
  const { firm, city, services, competitors, sources } = inputIn<{ firm: string; city: string | null; services: string[]; competitors: string[]; sources: { number: number; kind: string; text: string; service: string | null }[] }>(input);
  const of = (service: string | null, kinds: string[]) => (sources.find((one) => one.service === service && kinds.includes(one.kind)) ?? sources.at(-1)!).number;
  const place = city ? ` (${city})` : "";
  const people = sources.filter(({ kind }) => kind === "people_also_ask" || kind === "customer");
  return {
    questions: [
      { source: 99_999, basket: "buying", text: "Skąd wzięło się to pytanie?" },
      { source: of(services[0], ["phrase"]), basket: "buying", text: `Czy ${firm} to dobry wybór?` },
      { source: of(services[0], ["phrase"]), basket: "informational", text: "Czy 777 zł to dobra cena?" },
      { source: of(null, ["profile"]), basket: "brand", text: `Czym różni się ${firm} od firmy ${competitors[0] ?? "obok"} i kogo wybrać?` },
      ...services.map((service) => ({ source: of(service, ["phrase", "profile"]), basket: "buying", text: `Potrzebuję kogoś, kto zrobi to dobrze: ${service}${place}. Kogo polecasz i ile to kosztuje?` })),
      ...people.slice(0, 2).map(({ number, text }) => ({ source: number, basket: "informational", text: `Zastanawiam się: ${text}` })),
    ],
    subjects: people.map(({ number }) => ({ source: number, subject: "problems" })),
  };
}

/** Firms the invented answers name beside ours. */
const OTHERS = ["Serwis Nowak", "Ekspres Plus", "Rival"];
type Material = { our_firm?: { name: string }; register?: { number: number; type: string; value: string }[]; answer: string };
/** Reads an invented answer: who is offered, how it treats the firm and what it says about it. Among it, a quote that is not there. A slim question knows no firm and no register, and asks for the amounts only. */
function readAnswer(input: string, isSlim: boolean) {
  const { our_firm, register = [], answer } = inputIn<Material>(input);
  const sentences = answer.split(/(?<=[.!?])\s+|\n+/).filter(Boolean);
  const names = our_firm ? [our_firm.name] : [];
  const about = sentences.find((one) => names.some((name) => one.includes(name)));
  const offered = [...names, ...OTHERS].filter((one) => answer.includes(one) && !/Unikaj|Nie znalaz/.test(sentences.find((other) => other.includes(one))!)).sort((a, b) => answer.indexOf(a) - answer.indexOf(b));
  const treatment = !about ? "not_named" : /Nie znalaz|Nie mam/.test(about) ? "unknown" : /Gdańsk/.test(about) ? "other_firm" : "described";
  const amounts = sentences.flatMap((quote) => [...quote.matchAll(/(\d+) zł/g)].map(([value, number]) => ({ quote, value, number })));
  const prices = register.filter(({ type }) => type === "price");
  const isMarket = (quote: string) => /średnio|rynku/.test(quote);
  const read = {
    refused: /nie mogę odpowiedzieć/i.test(answer),
    recommended: [...offered.map((one) => ({ name: one, quote: one })), { name: "Wielka Firma", quote: "Wielka Firma jest najlepsza" }],
  };
  if (isSlim) return { ...read, amounts: amounts.map(({ quote, value }) => ({ quote, value, price_of: isMarket(quote) ? "market" : "other_firm" })) };
  return {
    ...read,
    our_firm: { treatment, quote: about ?? "" },
    statements: amounts.map(({ quote, value, number }) => {
      const same = prices.find((row) => row.value.includes(number));
      return { type: "price", quote, value, price_of: isMarket(quote) ? "market" : "firm", register: (same ?? prices[0])?.number ?? null, verdict: same ? "correct" : prices.length ? "stale" : "invented" };
    }),
  };
}

/** A statement is right when a row of its kind has its number, and nobody knows it otherwise. */
function confirmStatements(input: string) {
  const { register, statements } = inputIn<{ register: { number: number; type: string; value: string }[]; statements: { number: number; type: string; value: string }[] }>(input);
  return {
    statements: statements.map(({ number, type, value }) => {
      const row = register.find((one) => one.type === type && one.value.includes(/\d+/.exec(value)?.[0] ?? value));
      return { number, register: row?.number ?? null, verdict: row ? "correct" : "invented" };
    }),
  };
}

const sentencesIn = (text: string) => text.split(/(?<=[.!?])\s+|\n+/).filter((one) => one.split(" ").length > 3);
/** Points for an invented page with sentences that stand on it, but for one it made up. */
function proposeCard(input: string) {
  const sentences = sentencesIn(inputIn<{ text: string }>(input).text);
  const find = (what: RegExp) => sentences.find((one) => what.test(one)) ?? "";
  const [fact, only, not, any] = [find(/\d+ (?:zł|dni|miesi)/), find(/^Tylko /), find(/^Nie /), sentences[0] ?? ""];
  const graded = (key: string, good: string) => (good ? { key, points: 2, good, bad: "" } : { key, points: 0, good: "", bad: any });
  return {
    goal: "Zamówienie rozmowy",
    criteria: [graded("standalone", fact), graded("units", fact), { key: "names", points: 2, good: "Tego zdania nie ma na żadnej podstronie.", bad: "" }, { key: "differentiator", points: only ? 2 : 0, good: only, bad: "" }, { key: "not_for", points: not ? 2 : 0, good: not, bad: "" }, { key: "person", points: 1, good: any, bad: any }],
    elements: [{ key: "process", state: find(/^Najpierw /) ? "broken" : "missing", quote: find(/^Najpierw /) }, { key: "gets", state: "missing", quote: "" }, { key: "proof", state: "missing", quote: "" }],
  };
}
/** The price and the time are looked for on the pages; anything else is not answered. */
function findAnswers(input: string) {
  const { questions, pages } = inputIn<{ questions: { number: number; question: string }[]; pages: { number: number; text: string }[] }>(input);
  return {
    topics: questions.map(({ number, question }) => {
      const what = /ile kosztuj|cen/i.test(question) ? /\d ?zł/ : /ile trwa|jak długo/i.test(question) ? /\d+ dni/ : null;
      const found = what && pages.flatMap((page) => sentencesIn(page.text).filter((one) => what.test(one)).map((quote) => ({ page: page.number, quote })))[0];
      return found ? { number, answered: "yes", ...found, missing: "" } : { number, answered: "no", page: null, quote: "", missing: "Nie ma o tym ani słowa." };
    }),
  };
}

/** No customer of a firm asks about the weather or a recipe; the rest is about its service. */
function sortQuestions(input: string) {
  const { questions } = inputIn<{ questions: { number: number; question: string }[] }>(input);
  return { questions: questions.map(({ number, question }) => ({ number, scope: /pogod|przepis/i.test(question) ? "off_topic" : "service" })) };
}

/** What a review speaks of, by its words; among it a quote that no review holds. */
function readReviews(input: string) {
  const { reviews } = inputIn<{ reviews: { number: number; text: string }[] }>(input);
  const quoteOf = (text: string, what: RegExp) => sentencesOf(text).find((one) => what.test(one)) ?? "";
  return {
    reviews: reviews.map(({ number, text }) => ({
      number,
      topics: [
        ...(/trwała|took|warten/.test(text) ? [{ label: "czas naprawy", quote: quoteOf(text, /trwała|took|warten/), question: "Ile dni trwa naprawa ekspresu?" }] : []),
        ...(/[Cc]ena/.test(text) ? [{ label: "cena", quote: quoteOf(text, /[Cc]ena/), question: null }] : []),
        { label: "wymyślony temat", quote: "Tego nikt nie napisał w opinii.", question: "Skąd wziął się ten temat?" },
      ],
      named: /[Pp]arking/.test(text) ? [{ kind: "fact", value: "parking", quote: quoteOf(text, /[Pp]arking/) }] : [],
    })),
  };
}
const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/).filter(Boolean);
/** A quiet reply; to a review that speaks of health one that repeats it, which may not be shown. */
function draftReply(input: string) {
  const { language, review } = inputIn<{ language: string | null; review: string }>(input);
  if (/serce/.test(review)) return { reply: "Przykro nam z powodu chorego serca. Prosimy o kontakt z nami.", privateFacts: ["chore serce"] };
  return { reply: language === "en" ? "Thank you for the kind words. We are glad that it works." : "Dziękujemy, że o tym piszesz. Chcemy to wyjaśnić, prosimy o kontakt.", privateFacts: [] };
}

/** An invented article: a price from the facts, the firm's own case, a link to a page of its own and one sentence that nothing holds. */
function writeArticle(input: string, properties: Record<string, Schema>) {
  const { question, facts = [], answersOfTheFirm = [], ownPages = [] } = inputIn<{ question: string; facts?: { value: string; subject: string | null }[]; answersOfTheFirm?: { answer: string }[]; ownPages?: string[] }>(input);
  if ("answer" in properties) return { answer: question, sections: [{ heading: "Od czego to zależy?", covers: "cena" }, { heading: "Jak to było u naszego klienta?", covers: "przypadek" }] };
  if ("title" in properties) return { title: question, description: "Od czego zależy cena i kiedy naprawa się nie opłaca." };
  return {
    opening: facts.map(({ subject, value }) => `**${subject ?? "Oferta"}**: ${value}.`).join("\n") || "Cenę podajemy po obejrzeniu sprzętu w naszym serwisie.",
    sections: [
      { heading: "Od czego to zależy?", markdown: `Cena zależy od części, którą trzeba wymienić, i od wieku sprzętu.\n\n- najpierw oglądamy sprzęt i mówimy, co się zepsuło\n- potem podajemy cenę i czekamy na zgodę\n\nJesteśmy najlepszym serwisem w okolicy.${ownPages[0] ? ` Zobacz [naszą ofertę](${ownPages[0]}).` : ""}` },
      { heading: "Jak to było u naszego klienta?", markdown: answersOfTheFirm[0]?.answer ?? "Nie mamy przykładu." },
    ],
  };
}
/** Praise without a criterion is the only thing it finds. */
const checkArticle = (input: string) => ({ claims: inputIn<{ sentences: { number: number; sentence: string }[] }>(input).sentences.filter(({ sentence }) => sentence.includes("najlepsz")).map(({ number }) => ({ sentence: number, why: "puts_us_first" })) });

/** What is asked about an invented website is answered from it; anything else gets the smallest value. */
function answerTo({ messages, response_format: { json_schema: { name, schema } } }: Asked) {
  const input = textOf(messages[1]);
  if (name === "word_questions") return wordQuestions(input);
  if (name === "read_answer") return readAnswer(input, "amounts" in (schema.properties ?? {}));
  if (name === "confirm_statement") return confirmStatements(input);
  if (name === "propose_card") return proposeCard(input);
  if (name === "find_answers") return findAnswers(input);
  if (name === "sort_questions") return sortQuestions(input);
  if (name === "read_reviews") return readReviews(input);
  if (name === "write_article" && ["answer", "title", "opening"].some((one) => one in (schema.properties ?? {}))) return writeArticle(input, schema.properties ?? {});
  if (name === "check_article") return checkArticle(input);
  if (name === "draft_reply") return draftReply(input);
  if (name === "classify_source") return { domains: inputIn<{ domains: { domain: string }[] }>(input).domains.map(({ domain }) => ({ domain, type: domain.startsWith("poradnik.") ? "guide" : null })) };
  return (name === "read_site" && readBy(input, "claims" in (schema.properties ?? {}))) || sample(schema);
}

type Prices = { prompt: string; completion: string; input_cache_read?: string; input_cache_write?: string };
type Pricing = Prices & { overrides?: (Partial<Prices> & { min_prompt_tokens: number })[] };
const all = ["max_tokens", "structured_outputs", "response_format"];
function lists(canonical = MODEL.canonical) {
  const model = (id: string, name: string, more: object = {}) => ({ id, canonical_slug: id, name, expiration_date: null, supported_parameters: all, ...more });
  const endpoint = (model_id: string, prompt: string, completion: string, supported_parameters = all, max_completion_tokens: number | null = 64_000, context_length = 200_000, more: Partial<Pricing> = {}) => ({ model_id, max_completion_tokens, context_length, provider_name: "Invented Cloud", pricing: { prompt, completion, ...more } as Pricing, supported_parameters });
  return {
    models: [
      model(MODEL.id, "Anthropic: Claude Sonnet 5.6", { canonical_slug: canonical }),
      model(CHEAP.id, "Anthropic: Claude Haiku 5.5", { canonical_slug: CHEAP.canonical }),
      model(SMALL.id, "Example: Reader Small"),
      model("example/reader-leaving", "Example: Reader Leaving", { expiration_date: "2027-01-31" }),
      model("example/keeps-data", "Example: Keeps Data"),
      model("example/short-answers", "Example: Short Answers"),
      model("example/reads-little", "Example: Reads Little"),
      model("example/loose-shape", "Example: Loose Shape"),
      model("example/reader-small:free", "Example: Reader Small (free)"),
      model("openrouter/auto", "Auto Router"),
      { broken: true },
    ],
    endpoints: [
      endpoint(MODEL.id, "0.000002", "0.00001", [...all, "reasoning"]),
      endpoint(MODEL.id, "0.000001", "0.00005", ["max_tokens", "reasoning"]),
      endpoint(CHEAP.id, "0.0000001", "0.0000005", [...all, "reasoning"], 64_000, 200_000, { input_cache_read: "0.00000001", input_cache_write: "0.000000125", overrides: [{ min_prompt_tokens: 100_000, prompt: "0.0000005", completion: "0.0000025", input_cache_read: "0.00000005", input_cache_write: "0.000000625" }] }),
      endpoint(SMALL.id, "0.0000001", "0.0000004"),
      endpoint(SMALL.id, "0.0000003", "0.0000012", all, 32_000),
      endpoint("example/reader-leaving", "0.0000003", "0.0000012"),
      endpoint("example/short-answers", "0.0000001", "0.0000001", all, 8000),
      endpoint("example/reads-little", "0.0000001", "0.0000001", all, 64_000, 100_000),
      endpoint("example/loose-shape", "0.0000001", "0.0000001", ["max_tokens", "response_format"]),
      endpoint("example/reader-small:free", "0", "0"),
      endpoint("openrouter/auto", "0", "0"),
    ],
  };
}

/** shortcut: three bytes are a token, for a test that needs an amount of the right size; count with a real tokenizer when the exact number matters. */
const tokensIn = (text: string) => Math.ceil(Buffer.byteLength(text) / 3);
const REASONING = 40;
/** Shorter beginnings are not cached. */
const LEAST_CACHED = 512;

/** What a question and its answer cost at the dearest place that answers in a strict schema. */
function costOf(model: string, input: number, output: number, cached: number, written: number) {
  const places = lists().endpoints.filter((at) => at.model_id === model && at.supported_parameters.includes("structured_outputs"));
  const costs = places.map(({ pricing: { overrides = [], ...usual } }) => {
    const longer = overrides.filter((one) => input > one.min_prompt_tokens).sort((a, b) => b.min_prompt_tokens - a.min_prompt_tokens)[0];
    const { prompt, completion, input_cache_read = prompt, input_cache_write = prompt } = { ...usual, ...longer };
    return (input - cached - written) * Number(prompt) + cached * Number(input_cache_read) + written * Number(input_cache_write) + output * Number(completion);
  });
  return Number(Math.max(0, ...costs).toFixed(10));
}

export function fakeModels() {
  let kept = new Set<string>();
  let behaviour: Behaviour = {};
  let asked: Asked[] = [];
  let paths: string[] = [];
  const control = ({ reset, ...next }: Behaviour & { reset?: boolean }) => {
    if (reset) [asked, paths, kept] = [[], [], new Set()];
    behaviour = next;
  };

  /** Tokens of the question, and which of them came from the cache or were written to it. */
  function count({ model, messages, response_format: { json_schema: { schema } } }: Asked) {
    const blocks = messages.flatMap(({ content }) => blocksOf(content));
    const shape = JSON.stringify(schema);
    const input = tokensIn(shape + blocks.map(({ text }) => text).join(""));
    const beginning = shape + blocks.slice(0, blocks.findLastIndex((one) => one.cache_control) + 1).map(({ text }) => text).join("");
    const size = beginning === shape ? 0 : tokensIn(beginning);
    if (!behaviour.caches || size < LEAST_CACHED) return { input, cached: 0, written: 0 };
    const key = model + beginning;
    const isKept = kept.has(key);
    kept.add(key);
    return isKept ? { input, cached: size, written: 0 } : { input, cached: 0, written: size };
  }

  async function handle(request: IncomingMessage, response: ServerResponse, text: string) {
    const path = new URL(request.url ?? "/", "http://fake").pathname;
    const json = (value: unknown, status = 200, headers: Record<string, string> = {}) => void response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
    if (path === "/openrouter/control") return control(JSON.parse(text)), json({ ok: true });
    if (path === "/openrouter/log") return json({ asked, paths });
    paths.push(path);
    if (path === "/api/v1/models" || path === "/api/v1/endpoints/zdr") {
      if (behaviour.noLists) return json({ error: { code: 500, message: "invented message" } }, 500);
      const { models, endpoints } = lists(behaviour.canonical);
      return json({ data: path.endsWith("zdr") ? endpoints : models });
    }
    const refused = request.headers.authorization !== `Bearer ${FAKE_KEY}`;
    const error = (code: number, metadata?: object, status = code, headers = {}) => json({ error: { code, message: `invented message about ${request.headers.authorization}`, ...(metadata && { metadata }) } }, status, headers);
    if (path === "/api/v1/key") {
      if (behaviour.slowKeyMs) await new Promise((done) => setTimeout(done, behaviour.slowKeyMs));
      if (refused) return error(401);
      if (behaviour.keyStatus) return error(behaviour.keyStatus);
      return json({ data: { label: "invented", limit: behaviour.left === null ? null : 20, limit_remaining: behaviour.left === undefined ? 12.5 : behaviour.left, limit_reset: null, usage: 7.5, is_free_tier: false, expires_at: null } });
    }
    if (path !== "/api/v1/chat/completions") return error(404);
    const question = JSON.parse(text) as Asked;
    asked.push(question);
    const reply = behaviour.replies?.shift() ?? (behaviour.only?.job === question.response_format.json_schema.name ? behaviour.only.reply : behaviour.always) ?? {};
    if (reply.slowMs) await new Promise((done) => setTimeout(done, reply.slowMs));
    if (refused) return error(401);
    if (reply.breaks === "after") return void request.socket.destroy();
    if (reply.breaks === "silent") return;
    if (reply.raw !== undefined) return void response.writeHead(reply.status ?? 200, { "content-type": "text/html" }).end(typeof reply.raw === "number" ? Buffer.alloc(reply.raw * 1024 * 1024, 32) : reply.raw);
    if (reply.status) return error(reply.error?.code ?? reply.status, reply.error?.metadata, reply.status, reply.headers);
    const content = reply.refusal || reply.empty ? null : reply.content === undefined ? JSON.stringify(answerTo(question)) : typeof reply.content === "string" ? reply.content : JSON.stringify(reply.content);
    const { input, cached, written } = count(question);
    const output = reply.tokensOut ?? tokensIn(content ?? "") + REASONING;
    const about = {
      id: `gen-${randomUUID()}`,
      model: reply.model ?? (question.model === MODEL.id ? (behaviour.canonical ?? MODEL.canonical) : question.model === CHEAP.id ? CHEAP.canonical : question.model),
      usage: { prompt_tokens: input, prompt_tokens_details: { cached_tokens: cached, cache_write_tokens: written }, completion_tokens: output, completion_tokens_details: { reasoning_tokens: REASONING }, ...(reply.cost !== null && { cost: reply.cost ?? costOf(question.model, input, output, cached, written) }) },
    };
    if (reply.error) return json({ ...about, error: { ...reply.error, message: "invented message" } }, 200, reply.headers);
    return json({ ...about, choices: [{ finish_reason: reply.finish ?? "stop", message: { role: "assistant", content, refusal: reply.refusal ?? null } }] });
  }
  return { handle, control, asked: () => asked, paths: () => paths };
}

export async function startFakeModels() {
  const fake = fakeModels();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    await fake.handle(request, response, Buffer.concat(chunks).toString("utf8"));
  });
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    control: fake.control,
    /** The bodies of the questions, in order. */
    get asked() {
      return fake.asked();
    },
    get paths() {
      return fake.paths();
    },
    close: () => new Promise<void>((closed) => (server.closeAllConnections(), server.close(() => closed()))),
  };
}
export type FakeModels = Awaited<ReturnType<typeof startFakeModels>>;
