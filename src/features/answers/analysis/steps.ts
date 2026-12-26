import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { isOwn } from "@/lib/own-address";
import { db, type Tx } from "@/platform/db/client";
import { answer, answerReading, answerRuling, answerSource, answerStatement, MEASUREMENTS, mentionData, question, run, sourceDomain } from "@/platform/db/schema";
import { type Answer, askNow, placesOf } from "@/platform/providers/dataforseo";
import { ask, current } from "@/platform/providers/openrouter";
import { AT_ONCE, itemsOf, joinedUnits } from "@/platform/runs/joined-units";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { type CheckedReading, NOT_CONFIRMED, type Unchecked } from "./checked";
import { isOrdinary } from "./detect";
import { fingerprint, type Known, type KnownIn, type Us, usOf } from "./material";
import { mayBeOurs } from "./outcome";
import { PROMPT_VERSION } from "./prompt";
import { registerOfZero } from "./judged";
import { confirmOpen, readAnswer } from "./read-answer";
import { knownType, type Seen, speaksOfOthers, typeQuestion } from "./sources";
import { APP_UPDATED, lastMeasuring, readingsOf, rereadWith, type Row, type Version, versionOf } from "./versions";
import { countsForZero, rereadsOf, zeroStanding } from "./zero";

/** The run whose answers are read: the run itself, or the newest that asked before it. One that starts meanwhile changes nothing. */
async function measuredBy({ siteId, runId }: Pick<StepContext, "siteId" | "runId">) {
  const [own] = await db.select().from(run).where(eq(run.id, runId));
  const measured = own && (MEASUREMENTS as readonly string[]).includes(own.kind) ? own : own && (await lastMeasuring(siteId, own.createdAt));
  if (!measured) throw new StepError("skip", "no_answers");
  return measured;
}

/** A run that reads point zero again, against the facts of its day. */
const isZeroAgain = ({ parameters }: Pick<StepContext, "parameters">) => rereadWith(parameters) !== null;

/**
 * A step of a run that reads answers. While point zero speaks from another model, an analysis is refused before it pays for
 * anything. `notForZero`: a run that reads point zero again leaves it out. It reads what stands on the web now, or finds what
 * does not depend on the reading model and is left to the next analysis.
 */
const allowed = (step: StepDefinition, notForZero = false): StepDefinition => ({
  ...step,
  async units(context) {
    if (isZeroAgain(context)) {
      if (notForZero) throw new StepError("skip", "zero_as_it_was");
      return step.units(context);
    }
    const [own] = await db.select({ kind: run.kind }).from(run).where(eq(run.id, context.runId));
    if (own?.kind === "analysis" && (await zeroStanding(context.siteId)).state === "due") throw new StepError("final", "zero_reading_due");
    return step.units(context);
  },
});

/** A run reads with one model from its first answer to its last, and one that reads point zero again with the model it was started for. */
async function versionIn({ runId, parameters }: Pick<StepContext, "runId" | "parameters">): Promise<Version> {
  const asked = rereadWith(parameters);
  if (asked) return asked;
  const [first] = await db.select({ model: answerReading.model, canonical: answerReading.canonical, promptVersion: answerReading.promptVersion }).from(answerReading).where(eq(answerReading.runId, runId)).orderBy(asc(answerReading.readAt)).limit(1);
  if (first) return first;
  const { reading } = await current();
  // Without a model the question itself says what is missing.
  return { model: reading?.id ?? "", canonical: reading?.canonical ?? null, promptVersion: PROMPT_VERSION };
}

type Material = { us: Us; known: Known; madeWith: string; /** For a run that reads point zero again: which readings count for it. */ counts: ((one: Row) => boolean) | null };
const materials = new WeakMap<StepContext, Promise<Material>>();
/** What the answers are read with, put together once for each look at the run. */
function materialOf(context: StepContext, knownIn: KnownIn) {
  const { siteId, runId } = context;
  const make = async (): Promise<Material> => {
    const us = await usOf(siteId);
    if (!us) throw new StepError("final", "profile_not_confirmed");
    const zero = isZeroAgain(context) ? await measuredBy(context) : null;
    const known = await knownIn(zero ? { siteId, ...(await registerOfZero(siteId, zero)) } : { siteId, runId });
    return { us, known, madeWith: fingerprint(us, known), counts: zero && countsForZero((await readingsOf(zero.id)).rows, zero.id, await rereadsOf(siteId)) };
  };
  const ready = materials.get(context) ?? make();
  materials.set(context, ready);
  return ready;
}

const readAnswers = (needs: string[], knownIn: KnownIn): StepDefinition => ({
  key: "read_answers",
  provider: "openrouter",
  needs,
  atOnce: 4,
  apart: true,
  async units(context) {
    const measured = await measuredBy(context);
    // Older answers are never taken in by themselves, whatever model or prompt read them.
    const wanted = await db.select({ id: answer.id }).from(answer).where(and(eq(answer.siteId, context.siteId), eq(answer.state, "valid"), eq(answer.runId, measured.id))).orderBy(asc(answer.answeredAt), asc(answer.id));
    if (!wanted.length) throw new StepError("skip", "no_answers");
    return wanted.map(({ id }) => id);
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [[found], sources, version] = await Promise.all([
      db.select({ answer, question, isUs: answerRuling.isUs }).from(answer).innerJoin(question, eq(question.id, answer.questionId)).leftJoin(answerRuling, eq(answerRuling.answerId, answer.id)).where(eq(answer.id, unit)),
      db.select().from(answerSource).where(eq(answerSource.answerId, unit)),
      versionIn(context),
    ]);
    const material = await materialOf(context, knownIn);
    const { us, known, counts } = material;
    const text = found.answer.text!;
    const slim = !mayBeOurs({ text, businesses: found.answer.businesses, sources, basket: found.question.basket, isUs: found.isUs }, us);
    // What the register says changes nothing in a reading that was never shown it.
    const madeWith = slim ? "slim" : material.madeWith;
    const { promptVersion } = version;
    const read = await db.select({ reading: answerReading, open: answerStatement.position }).from(answerReading).leftJoin(answerStatement, and(eq(answerStatement.readingId, answerReading.id), eq(answerStatement.unchecked, NOT_CONFIRMED))).where(and(isNull(answerReading.problem), eq(answerReading.answerId, unit), eq(answerReading.promptVersion, promptVersion), ne(answerReading.runId, runId))).orderBy(desc(answerReading.readAt));
    // One with statements that were not compared with the whole register is finished when the answers are read again.
    // For point zero any reading that counts will do, open statements too: names and the listing changed since, and it would all be paid for again.
    const same = read.filter(({ reading: one }) => versionOf(one) === versionOf(version) && (counts ? counts(one) && (slim || !one.slim) : one.madeWith === madeWith));
    if (same.some(({ open }) => counts || slim || open === null)) return;
    const unfinished = same[0]?.reading;
    const { reading } = await current();
    if (promptVersion !== PROMPT_VERSION) throw new StepError("final", APP_UPDATED);
    if (reading && (reading.id !== version.model || reading.canonical !== version.canonical)) throw new StepError("final", "reading_model_changed");
    const row = { siteId, answerId: unit, runId, ...version, madeWith, slim };
    const store = ({ statements, ...read }: CheckedReading, modelCallId: string) => async (tx: Tx) => {
      const [stored] = await tx.insert(answerReading).values({ ...row, ...read, modelCallId }).returning({ id: answerReading.id });
      if (statements.length) await tx.insert(answerStatement).values(statements.map((one, position) => ({ readingId: stored.id, position: position + 1, ...one })));
    };
    try {
      // The unit names what it is read with: a register or a name changed half-way, or an update, makes another question.
      const firm = { name: us.brand, names: us.names.names.slice(1), website: us.host, city: us.city, services: us.services, notUs: us.names.notUs };
      const asker = { siteId, runStepId, unit: `${unit} ${madeWith} ${promptVersion}`, signal };
      if (unfinished) {
        const said = await db.select().from(answerStatement).where(eq(answerStatement.readingId, unfinished.id)).orderBy(asc(answerStatement.position));
        const statements = said.map(({ type, quote, value, priceOf, factId, verdict, unchecked }) => ({ type, quote, value, priceOf, factId, verdict, unchecked: unchecked as Unchecked | null }));
        const { refused, recommended, treatment, quote } = unfinished;
        const sure = await confirmOpen({ refused, recommended, treatment: treatment!, quote, statements }, { firm, known }, asker);
        return sure ? store(sure.read, sure.callId) : undefined;
      }
      const { read, callId } = await readAnswer({ question: found.question.text, text }, slim ? null : { firm, known }, asker);
      return store(read, callId);
    } catch (error) {
      if (!(error instanceof StepError) || error.kind !== "unit") throw error;
      return async (tx: Tx) => {
        await tx.insert(answerReading).values({ ...row, problem: error.code });
        return "unusable";
      };
    }
  },
});

const DOMAINS = 200;
/** No answer to many domains together, which one domain may still get. After any other failure, such as an unknown outcome, the next run asks. */
const ASKED_ALONE_AFTER = ["wrong_shape", "model_refused", "content_blocked", "answer_cut"];

/** Says once what kind of website each host is, from the pages it was seen with: by rule, and by the model for all that no rule knows. */
export async function typeHosts(seen: Seen[], { siteId, runStepId, signal }: Pick<StepContext, "siteId" | "runStepId" | "signal">): Promise<StoreUnit> {
  const typed = new Set((await db.select({ host: sourceDomain.host }).from(sourceDomain).where(inArray(sourceDomain.host, seen.map(({ host }) => host)))).map(({ host }) => host));
  const open = seen.filter(({ host }) => !typed.has(host));
  const rows: (typeof sourceDomain.$inferInsert)[] = open.flatMap(({ host }) => {
    const type = knownType(host);
    return type ? [{ host, type, typedBy: "rule" as const }] : [];
  });
  /** Gives back those that may be asked alone. */
  const askFor = async (these: Seen[]): Promise<Seen[]> => {
    const question = typeQuestion(these);
    // The unit names what is asked, so that other hosts or an update never meet the answer to another question.
    const unit = `domains ${createHash("sha256").update(`${question.promptVersion} ${question.input}`).digest("base64url").slice(0, 12)}`;
    try {
      const { result, callId } = await ask(question, { siteId, runStepId, unit, signal });
      const said = new Map(result.domains.map(({ domain, type }) => [domain, type]));
      rows.push(...these.flatMap(({ host }) => (said.has(host) ? [{ host, type: said.get(host)!, typedBy: "model" as const, modelCallId: callId }] : [])));
      return these.filter(({ host }) => !said.has(host));
    } catch (error) {
      if (!(error instanceof StepError) || error.kind !== "unit") throw error;
      return ASKED_ALONE_AFTER.includes(error.code) ? these : [];
    }
  };
  const unknown = open.filter(({ host }) => !knownType(host));
  // What the owner of one website writes must not decide about another one.
  const alone = unknown.filter((one) => speaksOfOthers(one, unknown));
  const together = unknown.filter((one) => !alone.includes(one));
  const left = together.length ? await askFor(together) : [];
  for (const one of [...(together.length > 1 ? left : []), ...alone]) await askFor([one]);
  return async (tx) => {
    if (rows.length) await tx.insert(sourceDomain).values(rows).onConflictDoNothing();
    if (rows.length < open.length) return "unusable";
  };
}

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
    return joinedUnits(context, unknown.slice(0, DOMAINS), AT_ONCE.domains);
  },
  async run(unit, context) {
    const measured = await measuredBy(context);
    const hosts = itemsOf(unit);
    const pages = await db.selectDistinct({ host: answerSource.host, url: answerSource.url, title: answerSource.title }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, measured.id), inArray(answerSource.host, hosts), eq(answerSource.cited, true))).orderBy(answerSource.url, answerSource.title);
    return typeHosts(hosts.map((host) => ({ host, pages: pages.filter((one) => one.host === host) })), context);
  },
});

const total = z.looseObject({ mentions: z.number() });
const COMPARED = z.looseObject({ items: z.array(z.looseObject({ key: z.string(), total })).nullish() });
const DOMAIN_ROWS = z.looseObject({ items: z.array(z.looseObject({ domain: z.string(), total })).nullish() });
const NAMED = z.looseObject({ total_count: z.number().nullish() });
/** `empty`: the database has nothing, which is not zero. `about`: the words that were looked for. */
export const MENTIONED = z.discriminatedUnion("state", [
  z.object({ state: z.enum(["empty", "not_supported"]), about: z.string(), country: z.string() }),
  z.object({ state: z.literal("found"), about: z.string(), country: z.string(), rows: z.array(z.object({ key: z.string(), mentions: z.number() })) }),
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
    const keep = (value: z.infer<typeof MENTIONED>, given?: Answer) => async (tx: Tx) => void (await tx.insert(mentionData).values({ runId, part: unit, value, callId: given?.callId, at: given?.readAt ?? new Date() }));
    const nothing = { about, country: us.country };
    if (!place) return keep({ state: "not_supported", ...nothing });
    const where = { platform, location_code: place.code, language_code: us.language };
    const word = (keyword: string, scope: "question" | "answer") => ({ keyword, search_scope: [scope], match_type: "word_match" as const });
    const rowsOf = <T,>(given: Answer, shape: z.ZodType<T>, rows: (read: T) => Rows) => {
      if (given.state === "empty") return keep({ state: "empty", ...nothing }, given);
      const read = shape.safeParse(given.result[0]).data;
      if (!read) throw new StepError("unit", "not_understood");
      const found = rows(read);
      return keep(found.length ? { state: "found", ...nothing, rows: found } : { state: "empty", ...nothing }, given);
    };
    try {
      if (part === "named") return rowsOf(await askNow({ endpoint: "mentions", params: { target: [{ keyword: us.brand }], ...where, limit: 10 }, rhythm: "monthly" }, asker), NAMED, ({ total_count: count }) => (count ? [{ key: us.brand, mentions: count }] : []));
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

/**
 * Reads what the assistants answered. `reread` reads the website again first and `knownIn` gives the register as that run saw
 * it: both belong to another feature, and the worker joins them. `after`: the steps that ask.
 */
export function readingSteps({ reread, knownIn }: { reread: StepDefinition; knownIn: KnownIn }, after: string[] = []): StepDefinition[] {
  return [allowed({ ...reread, needs: after }, true), allowed(readAnswers([...after, reread.key], knownIn)), allowed(typeSources(after), true), allowed({ ...readMentions, needs: after }, true)];
}
