import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { ownOf } from "@/lib/own-address";
import { holdsPerson, phraseOf, serviceOf, stems } from "@/lib/phrases";
import { db, type Tx } from "@/platform/db/client";
import { demandOf, isWorking, type PhraseOrigin, type QuestionSource } from "@/platform/db/question-kinds";
import { firm, followedPhrase, phrase, providerCall, run, site, topic, topicAnswer } from "@/platform/db/schema";
import { type Answer, askNow, type Question, queueStep, readSerp } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { LIMITS } from "./estimate";
import { type Candidate, groupPhrases } from "./grouping";
import { placeOf } from "./place";
import { queriesOf } from "./queries";
import { readPosition } from "./reading";
import { paramsOf } from "./steps";
import { firstTen, isRecentIn, RECENT_DAYS } from "./topics";

// The monthly list of new topics: what is known already, what the provider adds, how much each is searched for, who stands
// in Google for it, and which phrases mean the same. A run with a topic of its own does the same for that topic alone.

type Known = { text: string; coreKeyword: string | null; months: { year: number; month: number; volume: number }[]; cpc: number | null; competition: number | null; difficulty: number | null; intent: string | null };
type Kept = Partial<Known> & { text: string; service: string | null; origin: PhraseOrigin };
/** What the bank of questions knows. The worker joins it: a feature reads no other. */
export type Bank = {
  readPhrases: (answer: Answer<"phrase_ideas" | "phrase_related" | "phrase_matches" | "phrase_gap" | "phrase_overview">) => Known[];
  keepPhrases: (tx: Tx, siteId: string, place: { country: string; language: string }, found: Kept[], callId: string | null) => Promise<void>;
  addTopics: (tx: Tx, siteId: string, language: string, found: { question: string; source: QuestionSource; sourceText: string; service?: string | null; callId?: string | null }[]) => Promise<unknown>;
  asideOf: (siteId: string) => Promise<(text: string, origin: PhraseOrigin) => boolean>;
};

const LONGEST = 80;
const MOST_WORDS = 10;
/** What the provider takes. Anything longer is never sent, and never shortened: its figures would be of other words. */
export const fits = (text: string) => text.length > 0 && text.length <= LONGEST && text.split(" ").length <= MOST_WORDS;
/** Sources of the bank whose questions people asked by themselves. */
const ASKED: QuestionSource[] = ["people_also_ask", "customer", "team", "reviews"];

type Parameters = { topic?: string; /** What the typed topic brought. */ found?: string[]; /** Whose results this run reads, chosen once. */ chosen?: string[] };
async function start({ siteId, runId }: StepContext) {
  const [found] = await db.select({ site, parameters: run.parameters }).from(run).innerJoin(site, eq(site.id, run.siteId)).where(eq(run.id, runId));
  if (!found?.site.confirmedAt) throw new StepError("final", "profile_not_confirmed");
  const place = await placeOf(siteId);
  if (!place) throw new StepError("final", "market_unknown");
  const labs = { location_code: place.countryCode, language_code: place.language };
  const ofMarket = and(eq(phrase.siteId, siteId), eq(phrase.country, place.country), eq(phrase.language, place.language));
  return { firm: found.site, place, labs, ofMarket, ...(found.parameters as Parameters) };
}

const collectOwn = ({ asideOf }: Bank): StepDefinition => ({
  key: "collect_own",
  units: () => ["own"],
  async run(_unit, context) {
    const { siteId } = context;
    const { firm: own, place, topic: typed } = await start(context);
    const isAside = await asideOf(siteId);
    const rows: { text: string; origin: PhraseOrigin; topicId?: string }[] = [];
    if (typed) rows.push({ text: typed, origin: "typed" });
    else {
      const [newest] = await db.select({ runId: topicAnswer.runId }).from(topicAnswer).innerJoin(run, eq(run.id, topicAnswer.runId)).where(eq(run.siteId, siteId)).orderBy(desc(run.createdAt)).limit(1);
      const bank = await db.select({ id: topic.id, question: topic.question, scope: topic.scope, source: topic.source, state: topicAnswer.state })
        .from(topic).leftJoin(topicAnswer, and(eq(topicAnswer.topicId, topic.id), eq(topicAnswer.runId, newest?.runId ?? sql`null`))).where(eq(topic.siteId, siteId));
      const queries = await queriesOf(siteId, true);
      rows.push(
        ...queries.map((text) => ({ text, origin: "search_console" as const })),
        ...bank.filter(({ scope, source, state, question }) => !holdsPerson(question) && scope && isWorking(scope) && (ASKED.includes(source) || state === "no")).map(({ id, question }) => ({ text: phraseOf(question), origin: "asked" as const, topicId: id })),
      );
    }
    const usable = rows.filter(({ text, origin }) => fits(text) && (origin === "typed" || !isAside(text, origin)));
    const values = [...new Map(usable.toReversed().map((one) => [one.text, one])).values()].sort((a, b) => a.text.localeCompare(b.text))
      .map((one) => ({ ...one, siteId, country: place.country, language: place.language, service: serviceOf(one.text, own.services) }));
    if (!values.length) return;
    return async (tx) => void (await tx.insert(phrase).values(values).onConflictDoUpdate({ target: [phrase.siteId, phrase.country, phrase.language, phrase.text], set: { topicId: sql`coalesce(${phrase.topicId}, excluded.topic_id)` } }));
  },
});

const split = (unit: string) => [unit.split(" ", 1)[0], unit.slice(unit.indexOf(" ") + 1)] as const;
const nameOf = (host: string) => host.replace(/:\d+$/, "");
/** Words shorter than this join everything with everything. */
const SHORTEST = 4;
const wordsOf = (texts: string[]) => new Set(texts.flatMap(stems).filter((word) => word.length >= SHORTEST));

const expandPhrases = ({ readPhrases, keepPhrases, asideOf }: Bank): StepDefinition => ({
  key: "expand_phrases",
  provider: "dataforseo",
  needs: ["collect_own"],
  atOnce: 3,
  apart: true,
  async units(context) {
    const { firm: own, topic: typed } = await start(context);
    if (typed) return ["ideas", `match ${typed}`, `related ${typed}`];
    const services = own.services.map(phraseOf).filter(fits).slice(0, LIMITS.services);
    const rivals = await db.select({ host: firm.host }).from(firm).where(and(eq(firm.siteId, context.siteId), isNull(firm.until), sql`${firm.host} is not null`)).orderBy(firm.since, firm.name).limit(LIMITS.rivals);
    return [...(services.length ? ["ideas"] : []), ...services.flatMap((one) => [`match ${one}`, `related ${one}`]), ...rivals.map(({ host }) => `gap ${host}`)];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const { firm: own, place, labs, topic: typed } = await start(context);
    const [kind, about] = split(unit);
    const asker = { siteId, runStepId, unit, signal };
    const rhythm = "monthly" as const;
    const limits = typed ? LIMITS.typed : LIMITS;
    const answer =
      kind === "gap"
        ? // Word for word what the audit asks, so that one answer serves both.
          await askNow({ endpoint: "phrase_gap", params: { target1: nameOf(about), target2: nameOf(own.host), ...labs, intersections: false, item_types: ["organic"], limit: LIMITS.gap }, rhythm }, asker)
        : kind === "match"
          ? await askNow({ endpoint: "phrase_matches", params: { keyword: about, ...labs, limit: limits.matches }, rhythm }, asker)
          : kind === "related"
            ? await askNow({ endpoint: "phrase_related", params: { keyword: about, ...labs, depth: 2, limit: limits.related }, rhythm }, asker)
            : await askNow({ endpoint: "phrase_ideas", params: { keywords: typed ? [typed] : own.services.map(phraseOf).filter(fits).slice(0, LIMITS.services), ...labs, limit: limits.ideas }, rhythm }, asker);
    const isAside = await asideOf(siteId);
    const origin: PhraseOrigin = kind === "gap" || kind === "related" ? kind : "idea";
    const near = kind === "gap" ? wordsOf([...own.services, ...(await queriesOf(siteId, true))]) : null;
    const found = readPhrases(answer)
      .filter((one) => fits(one.text) && phraseOf(one.text) === one.text && !holdsPerson(one.text) && one.intent !== "navigational" && !isAside(one.text, origin) && (!near || stems(one.text).some((word) => near.has(word))))
      .map((one) => ({ ...one, service: serviceOf(one.text, own.services), origin }));
    return async (tx) => {
      await keepPhrases(tx, siteId, place, found, answer.callId);
      if (typed) await note(tx, runId, { found: found.map(({ text }) => text) });
    };
  },
});

/** Adds to what the run remembers, so that after a restart it goes on with the same phrases. */
async function note(tx: Pick<Tx, "select" | "update">, runId: string, { found, chosen }: Parameters) {
  const [held] = await tx.select({ parameters: run.parameters }).from(run).where(eq(run.id, runId)).for("update");
  const before = held.parameters as Parameters;
  await tx.update(run).set({ parameters: { ...before, ...(found && { found: [...new Set([...(before.found ?? []), ...found])] }), ...(chosen && { chosen }) } }).where(eq(run.id, runId));
}

type Row = typeof phrase.$inferSelect;
/** What is worth paying for first: what customers type or ask already, then what is close to the offer, then what is searched for most. */
function byPriority(rows: Row[], services: string[], followed: Set<string>): Row[] {
  const near = wordsOf(services);
  const tier = ({ id, text, origin }: Row) => (origin === "typed" ? 0 : followed.has(id) || origin === "search_console" ? 1 : origin === "asked" ? 2 : stems(text).some((word) => near.has(word)) ? 3 : 4);
  const ranked = rows.map((row) => ({ row, tier: tier(row), median: demandOf(row.months)?.median ?? -1 }));
  return ranked.sort((a, b) => a.tier - b.tier || b.median - a.median || a.row.text.localeCompare(b.row.text)).map(({ row }) => row);
}

/** The phrases that may stand in the list: still about the firm, searched for by people, and nobody's name. */
async function listed(context: StepContext, asideOf: Bank["asideOf"], only?: string[]) {
  const { firm: own, ofMarket } = await start(context);
  const [isAside, queries, follows] = await Promise.all([
    asideOf(context.siteId), queriesOf(context.siteId, false),
    db.select({ id: followedPhrase.phraseId }).from(followedPhrase).where(and(eq(followedPhrase.siteId, context.siteId), isNull(followedPhrase.endedAt))),
  ]);
  const [common, followed] = [new Set(queries), new Set(follows.map(({ id }) => id))];
  const rows = await db.select().from(phrase).where(and(ofMarket, only ? inArray(phrase.text, only) : undefined));
  const kept: Row[] = [];
  for (const [i, row] of rows.entries()) {
    // Every phrase is held against every name: between two portions the worker answers its heartbeats.
    if (i % 50 === 49) await new Promise(setImmediate);
    const isAlive = !row.service || own.services.includes(row.service);
    // This app put it together, and nobody is known to type it.
    const isTyped = row.origin !== "made" || !!demandOf(row.months)?.median;
    // A query of Search Console may have been kept before anybody asked whether it tells of one person.
    const isCommon = row.origin !== "search_console" || followed.has(row.id) || common.has(row.text);
    if (isAlive && isTyped && isCommon && fits(row.text) && row.intent !== "navigational" && (row.origin === "typed" || !isAside(row.text, row.origin))) kept.push(row);
  }
  return byPriority(kept, own.services, followed);
}
const ofTopic = ({ topic: typed, found }: Parameters) => (typed ? [typed, ...(found ?? [])] : undefined);

const readPhraseDemand = ({ readPhrases, keepPhrases, asideOf }: Bank): StepDefinition => ({
  key: "read_phrase_demand",
  provider: "dataforseo",
  needs: ["expand_phrases"],
  units: () => ["phrases"],
  async run(unit, context) {
    const { siteId, runStepId, signal } = context;
    const { place, labs, ofMarket, ...parameters } = await start(context);
    const only = ofTopic(parameters);
    const old = new Set((await db.select({ id: phrase.id }).from(phrase).where(and(ofMarket, or(isNull(phrase.readAt), lt(phrase.readAt, sql`now() - make_interval(days => ${RECENT_DAYS})`))))).map(({ id }) => id));
    const asked = (await listed(context, asideOf, only)).filter(({ id }) => old.has(id)).slice(0, only ? LIMITS.typed.phrases : LIMITS.phrases);
    if (!asked.length) return;
    const answer = await askNow({ endpoint: "phrase_overview", params: { keywords: asked.map(({ text }) => text).sort(), ...labs }, rhythm: "monthly" }, { siteId, runStepId, unit, signal });
    const read = new Map(readPhrases(answer).map((one) => [one.text, one]));
    // One that the provider leaves out was asked for too: "no data", and not "not read yet".
    const nothing = { coreKeyword: null, months: [], cpc: null, competition: null, difficulty: null, intent: null };
    return (tx) => keepPhrases(tx, siteId, place, asked.map(({ text, service }) => ({ ...nothing, ...read.get(text), text, service, origin: "made" })), answer.callId);
  },
});

const readGroupResults = ({ addTopics, asideOf }: Bank): StepDefinition => ({
  ...queueStep<Question<"google_results">>({
    key: "read_group_results",
    async questions(context) {
      const { place, chosen, ...parameters } = await start(context);
      let texts = chosen;
      if (!texts) {
        const only = ofTopic(parameters);
        texts = (await listed(context, asideOf, only)).slice(0, only ? LIMITS.typed.results : LIMITS.results).map(({ text }) => text);
        await db.transaction((tx) => note(tx, context.runId, { chosen: texts }));
      }
      return Object.fromEntries(texts.map((text) => [text, { endpoint: "google_results", params: paramsOf(text, place.language, place.locationCode), rhythm: "monthly" }]));
    },
    async store(text, first, context) {
      const { firm: own, place, ofMarket } = await start(context);
      const answer = await first();
      const { rank, url, problem } = readPosition(answer, ownOf(own));
      const { people_also_ask: block } = readSerp(answer);
      const asked = block.state === "present" ? block.items.flatMap(({ items }) => (items ?? []).flatMap(({ title }) => (title?.trim() ? [title.trim()] : []))) : [];
      return async (tx) => {
        // An answer that ends early proves no absence, so the phrase stays unread.
        if (!problem) await tx.update(phrase).set({ resultsCallId: answer.callId, ownRank: rank, ownUrl: rank ? url : null }).where(and(ofMarket, eq(phrase.text, text)));
        await addTopics(tx, context.siteId, place.language, asked.map((title) => ({ question: title, source: "people_also_ask", sourceText: title, service: serviceOf(title, own.services), callId: answer.callId })));
        // A short answer is an answer: its phrase says "not read", and nobody has to do anything about the run.
        if (problem === "not_understood") return "unusable";
      };
    },
  }),
  needs: ["read_phrase_demand"],
});

const AT_ONCE = 10;
const groupAll = ({ asideOf }: Bank): StepDefinition => ({
  key: "group_phrases",
  needs: ["read_group_results"],
  units: () => ["groups"],
  async run(_unit, context) {
    const { ofMarket, place } = await start(context);
    const rows = await listed(context, asideOf);
    const recent = new Set((await db.select({ id: providerCall.id }).from(providerCall).where(and(inArray(providerCall.id, rows.flatMap(({ resultsCallId }) => resultsCallId ?? [])), isRecentIn(place)))).map(({ id }) => id));
    const working = new Map((await db.select({ id: topic.id, scope: topic.scope }).from(topic).where(eq(topic.siteId, context.siteId))).map(({ id, scope }) => [id, isWorking(scope)]));
    const all: (Candidate & { row: Row })[] = [];
    for (let from = 0; from < rows.length; from += AT_ONCE)
      all.push(...(await Promise.all(rows.slice(from, from + AT_ONCE).map(async (row) => ({ text: row.text, core: row.coreKeyword, median: row.readAt ? (demandOf(row.months)?.median ?? null) : null, urls: [...(await firstTen(row.resultsCallId && recent.has(row.resultsCallId) ? row.resultsCallId : null))], row })))));
    const byText = new Map(all.map((one) => [one.text, one.row]));
    const placed = [...groupPhrases(all)].flatMap(([head, texts]) => {
      const members = texts.map((text) => byText.get(text)!);
      const joined = members.find(({ topicId }) => topicId && working.get(topicId))?.topicId ?? null;
      return members.map(({ id }) => ({ id, head, topicId: joined }));
    });
    return async (tx) => {
      await tx.update(phrase).set({ groupHead: null }).where(ofMarket);
      if (!placed.length) return;
      const columns = [placed.map(({ id }) => id), placed.map(({ head }) => head), placed.map(({ topicId }) => topicId)];
      // A question that a member chose stays.
      await tx.execute(sql`update ${phrase} set group_head = v.head, topic_id = coalesce(${phrase.topicId}, v.topic_id) from unnest(${sql.param(columns[0])}::uuid[], ${sql.param(columns[1])}::text[], ${sql.param(columns[2])}::uuid[]) as v(id, head, topic_id) where ${phrase.id} = v.id`);
    };
  },
});

export const keywordSteps = (bank: Bank): StepDefinition[] => [collectOwn(bank), expandPhrases(bank), readPhraseDemand(bank), readGroupResults(bank), groupAll(bank)];
