import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { isOwn } from "@/lib/own-address";
import { db, type Tx } from "@/platform/db/client";
import { answer, answerReading, answerSource, answerStatement, mentionData, question, run, sourceDomain } from "@/platform/db/schema";
import { type Answer, askNow, placesOf } from "@/platform/providers/dataforseo";
import { ask, current } from "@/platform/providers/openrouter";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { checked } from "./checked";
import { isOrdinary } from "./detect";
import { keepNoise } from "./judged";
import { fingerprint, type Known, type KnownIn, type Us, usOf } from "./material";
import { PROMPT_VERSION, readingQuestion } from "./prompt";
import { knownType, typeQuestion } from "./sources";
import { isSame, lastMeasuring, MEASURING, type Version } from "./versions";

/** The run whose answers are read: the run itself, or the newest that asked when this one only reads. */
async function measuredBy({ siteId, runId }: Pick<StepContext, "siteId" | "runId">) {
  const [own] = await db.select().from(run).where(eq(run.id, runId));
  const measured = own && (MEASURING as readonly string[]).includes(own.kind) ? own : await lastMeasuring(siteId);
  if (!measured) throw new StepError("skip", "no_answers");
  return measured;
}

/** A run reads with one model from its first answer to its last. */
async function versionOf(runId: string): Promise<Version> {
  const [first] = await db.select({ model: answerReading.model, promptVersion: answerReading.promptVersion }).from(answerReading).where(eq(answerReading.runId, runId)).orderBy(asc(answerReading.readAt)).limit(1);
  if (first) return first;
  const { reading } = await current();
  // Without a model the question itself says what is missing.
  return { model: reading?.id ?? "", promptVersion: PROMPT_VERSION };
}

type Material = { us: Us; known: Known; madeWith: string };
const materials = new WeakMap<StepContext, Map<string, Promise<Material>>>();
/** What the answers of one run are read with, put together once for each look at the run. */
function materialOf(context: StepContext, answersOf: { id: string; createdAt: Date }, isNewest: boolean, knownIn: KnownIn) {
  const ready = materials.get(context) ?? new Map<string, Promise<Material>>();
  materials.set(context, ready);
  const { siteId, runId } = context;
  const make = async (): Promise<Material> => {
    const us = await usOf(siteId);
    if (!us) throw new StepError("final", "profile_not_confirmed");
    // An old answer is compared with what was true when it was given.
    const known = await knownIn(isNewest ? { siteId, runId } : { siteId, runId: answersOf.id, at: answersOf.createdAt });
    return { us, known, madeWith: fingerprint(us, known) };
  };
  if (!ready.has(answersOf.id)) ready.set(answersOf.id, make());
  return ready.get(answersOf.id)!;
}

const readAnswers = (needs: string[], knownIn: KnownIn): StepDefinition => ({
  key: "read_answers",
  provider: "openrouter",
  needs,
  atOnce: 4,
  apart: true,
  async units(context) {
    const { siteId, runId } = context;
    const [measured, version] = await Promise.all([measuredBy(context), versionOf(runId)]);
    const [answers, rows] = await Promise.all([
      db.select({ id: answer.id, runId: answer.runId, at: run.createdAt }).from(answer).innerJoin(run, eq(run.id, answer.runId)).where(and(eq(answer.siteId, siteId), eq(answer.state, "valid"))).orderBy(asc(answer.answeredAt), asc(answer.id)),
      db.select({ answerId: answerReading.answerId, runId: answerReading.runId, model: answerReading.model, promptVersion: answerReading.promptVersion, problem: answerReading.problem }).from(answerReading).where(eq(answerReading.siteId, siteId)),
    ]);
    const of = Map.groupBy(rows, ({ answerId }) => answerId);
    // Older answers are read when this model or prompt has not read them; what this run read stays its work.
    const wanted = answers.filter(({ id, runId: from, at }) => from === measured.id || (at < measured.createdAt && ((of.get(id) ?? []).some((one) => one.runId === runId) || !(of.get(id) ?? []).some((one) => !one.problem && isSame(one, version)))));
    if (!wanted.length) throw new StepError("skip", "no_answers");
    return wanted.map(({ id }) => id);
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [[found], measured, version] = await Promise.all([
      db.select({ answer, question: question.text, run }).from(answer).innerJoin(question, eq(question.id, answer.questionId)).innerJoin(run, eq(run.id, answer.runId)).where(eq(answer.id, unit)),
      measuredBy(context),
      versionOf(runId),
    ]);
    const isNewest = found.run.id === measured.id;
    const { us, known, madeWith } = await materialOf(context, found.run, isNewest, knownIn);
    const { model, promptVersion } = version;
    const same = await db.select({ madeWith: answerReading.madeWith }).from(answerReading).where(and(isNull(answerReading.problem), eq(answerReading.answerId, unit), eq(answerReading.model, model), eq(answerReading.promptVersion, promptVersion), ne(answerReading.runId, runId)));
    if (same.some((one) => !isNewest || one.madeWith === madeWith)) return;
    const { reading } = await current();
    if (reading && (reading.id !== model || promptVersion !== PROMPT_VERSION)) throw new StepError("final", "reading_model_changed");
    const row = { siteId, answerId: unit, runId, model, promptVersion, madeWith };
    try {
      const { result, callId } = await ask(readingQuestion({ question: found.question, text: found.answer.text! }, { name: us.brand, names: us.names.names.slice(1), website: us.host, city: us.city, services: us.services, notUs: us.names.notUs }, known.facts), { siteId, runStepId, unit, signal });
      const { statements, ...read } = checked(result, found.answer.text!, known.facts, known.listing);
      return async (tx: Tx) => {
        const [stored] = await tx.insert(answerReading).values({ ...row, ...read, modelCallId: callId }).returning({ id: answerReading.id });
        if (statements.length) await tx.insert(answerStatement).values(statements.map((one, position) => ({ readingId: stored.id, position: position + 1, ...one })));
      };
    } catch (error) {
      if (!(error instanceof StepError) || error.kind !== "unit") throw error;
      return async (tx: Tx) => {
        await tx.insert(answerReading).values({ ...row, problem: error.code });
        return "unusable";
      };
    }
  },
});

/** The pages shown to the model when it says what a domain is. */
const EXAMPLES = 5;
const DOMAINS = 200;

const typeSources = (needs: string[]): StepDefinition => ({
  key: "type_sources",
  provider: "openrouter",
  needs,
  atOnce: 4,
  apart: true,
  async units(context) {
    const measured = await measuredBy(context);
    const [own] = await db.select({ at: run.createdAt }).from(run).where(eq(run.id, context.runId));
    const us = await usOf(context.siteId);
    const [hosts, typed] = await Promise.all([
      db.selectDistinct({ host: answerSource.host, url: answerSource.url }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, measured.id), eq(answer.state, "valid"), eq(answerSource.cited, true))),
      db.select({ host: sourceDomain.host, at: sourceDomain.at }).from(sourceDomain),
    ]);
    const before = new Set(typed.filter(({ at }) => at < own.at).map(({ host }) => host));
    const unknown = [...new Set(hosts.filter(({ url }) => !us || !isOwn(url, us.own)).map(({ host }) => host))].filter((host) => !before.has(host)).sort();
    if (!unknown.length) throw new StepError("skip", "all_typed");
    return unknown.slice(0, DOMAINS);
  },
  async run(host, context) {
    const { siteId, runStepId, signal } = context;
    const [stored] = await db.select().from(sourceDomain).where(eq(sourceDomain.host, host));
    if (stored) return;
    const rule = knownType(host);
    if (rule) return async (tx) => void (await tx.insert(sourceDomain).values({ host, type: rule, typedBy: "rule" }).onConflictDoNothing());
    const measured = await measuredBy(context);
    const pages = await db.selectDistinct({ url: answerSource.url, title: answerSource.title }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, measured.id), eq(answerSource.host, host), eq(answerSource.cited, true))).orderBy(answerSource.url).limit(EXAMPLES);
    const { result, callId } = await ask(typeQuestion(host, pages), { siteId, runStepId, unit: host, signal });
    return async (tx) => void (await tx.insert(sourceDomain).values({ host, type: result.type, typedBy: "model", modelCallId: callId }).onConflictDoNothing());
  },
});

const total = z.looseObject({ mentions: z.number() });
const COMPARED = z.looseObject({ items: z.array(z.looseObject({ key: z.string(), total })).nullish() });
const DOMAIN_ROWS = z.looseObject({ items: z.array(z.looseObject({ domain: z.string(), total })).nullish() });
const NAMED = z.looseObject({ total_count: z.number().nullish(), items: z.array(z.looseObject({ question: z.string() })).nullish() });
/** `empty`: the database has nothing, which is not zero. `about`: the words that were looked for. */
export const MENTIONED = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["empty", "not_supported"]), about: z.string(), country: z.string() }),
  z.object({ state: z.literal("found"), about: z.string(), country: z.string(), rows: z.array(z.object({ key: z.string(), mentions: z.number() })), more: z.array(z.string()).default([]) }),
]);
type Rows = { key: string; mentions: number }[];
const ROWS = 20;

const readMentions: StepDefinition = {
  key: "read_mentions",
  provider: "dataforseo",
  apart: true,
  async units({ siteId }) {
    const us = await usOf(siteId);
    if (!us) throw new StepError("final", "profile_not_confirmed");
    // The database counts words. Of an ordinary word, or of a name that others share, it would count somebody else.
    const isClear = !isOrdinary(us.brand) && !us.names.notUs.length;
    const rivals = us.rivals.filter(({ name }) => !isOrdinary(name));
    const units = (["google", "chat_gpt"] as const).flatMap((platform) => [...(isClear ? [`named ${platform}`, ...(rivals.length ? [`compared ${platform}`] : [])] : []), ...(us.services.length ? [`sources ${platform}`] : [])]);
    if (us.services.length) units.push("search_results chat_gpt");
    if (!units.length) throw new StepError("skip", "name_not_clear");
    return units;
  },
  async run(unit, { siteId, runId, runStepId, signal }) {
    const us = (await usOf(siteId))!;
    const [part, platform] = unit.split(" ") as ["named" | "compared" | "sources" | "search_results", "google" | "chat_gpt"];
    const place = await placesOf(us.country, signal);
    const asker = { siteId, runStepId, unit, signal };
    const [service] = us.services;
    const about = part === "named" || part === "compared" ? us.brand : service;
    const keep = (value: z.input<typeof MENTIONED>, given?: Answer) => async (tx: Tx) => void (await tx.insert(mentionData).values({ runId, part: unit, value, callId: given?.callId, at: given?.readAt ?? new Date() }));
    const nothing = { about, country: us.country };
    if (!place) return keep({ state: "not_supported", ...nothing });
    const where = { platform, location_code: place.code, language_code: us.language };
    const word = (keyword: string, scope: "question" | "answer") => ({ keyword, search_scope: [scope], match_type: "word_match" as const });
    const rowsOf = <T,>(given: Answer, shape: z.ZodType<T>, rows: (read: T) => Rows, more: (read: T) => string[] = () => []) => {
      if (given.state === "empty") return keep({ state: "empty", ...nothing }, given);
      const read = shape.safeParse(given.result[0]).data;
      if (!read) throw new StepError("unit", "not_understood");
      const found = rows(read);
      return keep(found.length ? { state: "found", ...nothing, rows: found, more: more(read) } : { state: "empty", ...nothing }, given);
    };
    try {
      if (part === "named") return rowsOf(await askNow({ endpoint: "mentions", params: { target: [{ keyword: us.brand }], ...where, limit: 10 }, rhythm: "monthly" }, asker), NAMED, ({ total_count: count }) => (count ? [{ key: us.brand, mentions: count }] : []), ({ items }) => (items ?? []).map((one) => one.question));
      if (part === "compared") {
        const firms = [us.brand, ...us.rivals.map(({ name }) => name).filter((name) => !isOrdinary(name) && name !== us.brand)].slice(0, 10);
        // A firm that is not in the answer is one the database does not know. It has no number, and none is made up.
        return rowsOf(await askNow({ endpoint: "mentions_compared", params: { targets: firms.map((name) => ({ key: name, target: [word(name, "answer")] })), ...where }, rhythm: "monthly" }, asker), COMPARED, ({ items }) => (items ?? []).filter(({ key }) => firms.includes(key)).map(({ key, total: { mentions } }) => ({ key, mentions })));
      }
      return rowsOf(await askNow({ endpoint: "mentions_domains", params: { target: [word(service, "question")], links_scope: part, ...where, limit: ROWS }, rhythm: "monthly" }, asker), DOMAIN_ROWS, ({ items }) => (items ?? []).map(({ domain: key, total: { mentions } }) => ({ key, mentions })));
    } catch (error) {
      if (error instanceof StepError && error.kind === "unit" && error.code === "not_supported") return keep({ state: "not_supported", ...nothing });
      throw error;
    }
  },
};

const countNoise = (needs: string[]): StepDefinition => ({
  key: "count_noise",
  needs,
  async units({ siteId }) {
    const [zero] = await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"))).limit(1);
    if (!zero) throw new StepError("skip", "no_point_zero");
    return ["noise"];
  },
  run: async (_, { siteId }) => noiseOfSite(siteId),
});
/** Point zero is the measure of every later change, so its noise follows each correction. */
export async function noiseOfSite(siteId: string) {
  const zeros = await db.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "point_zero"), inArray(run.status, ["running", "waiting", "done", "partial"])));
  for (const { id } of zeros) await keepNoise(siteId, id);
}

/**
 * Reads what the assistants answered. `reread` reads the website again first and `knownIn` gives the register as that run saw
 * it: both belong to another feature, and the worker joins them. `after`: the steps that ask.
 */
export function readingSteps({ reread, knownIn }: { reread: StepDefinition; knownIn: KnownIn }, after: string[] = []): StepDefinition[] {
  return [{ ...reread, needs: after }, readAnswers([...after, reread.key], knownIn), typeSources(after), { ...readMentions, needs: after }, countNoise(["read_answers"])];
}
