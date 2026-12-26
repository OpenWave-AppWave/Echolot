import { and, asc, eq, isNull } from "drizzle-orm";
import { serviceOf } from "@/lib/phrases";
import { db } from "@/platform/db/client";
import { phrase, question, questionSet, site, topic } from "@/platform/db/schema";
import { type Answer, askNow, placesOf, readSerp } from "@/platform/providers/dataforseo";
import { ask } from "@/platform/providers/openrouter";
import { AT_LIMIT, type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { type Candidate, compose } from "./compose";
import { demandOf, isSetAside, isWorking, type Scope } from "@/platform/db/question-kinds";
import { basePhrases, current, demandFor, mainPhrases, phrasesToAsk } from "./demand";
import { readAiVolume, readPhrases, readSuggestions, readTrend } from "./demand-reads";
import { type FirmNow, firmNow } from "./firm";
import { lockSets, nextVersion } from "./locks";
import { fromPatterns } from "./patterns";
import { LONGEST } from "./rules";
import { type KnownFirm, scopeByRules } from "./scope";
import { sortQuestions } from "./sort";
import { addTopics, keepPhrases, knownFirm, linkPhrase, type Place, phrasesOf } from "./topics";
import { type Material, wordedCandidates, wordingQuestion } from "./wording";

/** Services a customer's words are read for, the most important first. */
const MOST_SERVICES = 10;
const MOST_PHRASES = 700;
const IDEAS = 100;
const AI_PHRASES = 100;
const DEPTH = 10;

async function start({ siteId, signal }: StepContext) {
  const now = await firmNow(siteId);
  if (!now) throw new StepError("final", "profile_not_confirmed");
  if (!now.services.length) throw new StepError("final", "no_services");
  const [found] = await db.select({ locationCode: site.locationCode }).from(site).where(eq(site.id, siteId));
  const places = await placesOf(now.country, signal);
  return { firm: now, place: places && { country: now.country, countryCode: places.code, language: now.language, locationCode: found.locationCode ?? places.code } };
}
/** Where the questions are asked from. The provider may not know the country at all. */
async function market(context: StepContext) {
  const { firm: now, place } = await start(context);
  if (!place) throw new StepError("final", "market_unknown");
  return { firm: now, place };
}

const known = (rows: (typeof phrase.$inferSelect)[]) => rows.map(({ text, service, cpc, months }) => ({ phrase: text, service, cpc, months }));

/** Null: the provider has no data for the country or language, which says nothing about the site. */
async function orNoData<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof StepError && error.code === "not_supported") return null;
    throw error;
  }
}

const readSuggested: StepDefinition = {
  key: "read_suggestions",
  provider: "dataforseo",
  atOnce: 5,
  units: async (context) => (await market(context)).firm.services.slice(0, MOST_SERVICES),
  async run(service, context) {
    const { siteId, runStepId, signal } = context;
    const { place } = await market(context);
    const answer = await askNow({ endpoint: "phrase_suggestions", params: { keyword: service, location_code: place.locationCode, language_code: place.language }, rhythm: "monthly" }, { siteId, runStepId, unit: service, signal });
    const found = readSuggestions(answer).map((text) => text.toLowerCase().trim()).filter((text) => text && text.length <= 80 && text.split(/\s+/).length <= 10);
    return (tx) => keepPhrases(tx, siteId, place, found.map((text) => ({ text, service, origin: "suggested" })), answer.callId);
  },
};

const readDemand: StepDefinition = {
  key: "read_demand",
  provider: "dataforseo",
  needs: ["read_suggestions"],
  atOnce: 2,
  units: () => ["phrases", "ideas"],
  async run(unit, context) {
    const { siteId, runStepId, signal } = context;
    const { firm: now, place } = await market(context);
    const asker = { siteId, runStepId, unit, signal };
    const where = { location_code: place.countryCode, language_code: place.language };
    const base = basePhrases(now.services, now.language, now.city);
    if (unit === "ideas") {
      const answer = await orNoData(askNow({ endpoint: "phrase_ideas", params: { keywords: base.slice(0, 200).map((one) => one.phrase), ...where, limit: IDEAS }, rhythm: "monthly" }, asker));
      if (!answer) return;
      return (tx) => keepPhrases(tx, siteId, place, readPhrases(answer).map((one) => ({ ...one, service: serviceOf(one.text, now.services), origin: "idea" })), answer.callId);
    }
    // Only what is the same when the step runs again, so that a paid answer is used and not bought twice.
    const kept = current(await phrasesOf(siteId, place), now).filter(({ origin }) => origin === "suggested");
    const services = new Map([...kept.map(({ text, service }) => [text, service] as const), ...base.map((one) => [one.phrase, one.service] as const)]);
    const all = [...new Set([...base.map((one) => one.phrase), ...kept.map(({ text }) => text)])].filter((text) => text.length <= 80 && text.split(" ").length <= 10).slice(0, MOST_PHRASES);
    const answer = await orNoData(askNow({ endpoint: "phrase_overview", params: { keywords: all, ...where }, rhythm: "monthly" }, asker));
    const read = new Map((answer ? readPhrases(answer) : []).map((one) => [one.text, one]));
    const nothing = { coreKeyword: null, months: [], cpc: null, competition: null, difficulty: null, intent: null };
    return (tx) => keepPhrases(tx, siteId, place, all.map((text) => ({ ...nothing, ...read.get(text), text, service: services.get(text) ?? null, origin: "made" })), answer?.callId ?? null);
  },
};

const readQuestions: StepDefinition = {
  key: "read_questions",
  provider: "dataforseo",
  needs: ["read_demand"],
  atOnce: 6,
  async units(context) {
    const { firm: now, place } = await market(context);
    const phrases = known(current(await phrasesOf(context.siteId, place), now));
    return [...phrasesToAsk(phrases, now.services).map((one) => `asked ${one}`), ...(mainPhrases(phrases).length ? ["trend"] : []), ...(phrases.length ? ["ai_volume"] : [])];
  },
  async run(unit, context) {
    const { siteId, runStepId, signal } = context;
    const { firm: now, place } = await market(context);
    const asker = { siteId, runStepId, unit, signal };
    const rows = current(await phrasesOf(siteId, place), now);
    const of = (text: string) => and(eq(phrase.siteId, siteId), eq(phrase.country, place.country), eq(phrase.language, place.language), eq(phrase.text, text));
    if (unit === "trend") {
      const main = mainPhrases(known(rows));
      const answer = await orNoData(askNow({ endpoint: "phrase_trend", params: { keywords: main, location_code: place.countryCode, time_range: "past_12_months" }, rhythm: "monthly" }, asker));
      if (!answer) return;
      return async (tx) => {
        for (const { phrase: text, trend } of readTrend(answer, main)) await tx.update(phrase).set({ trend }).where(of(text));
      };
    }
    if (unit === "ai_volume") {
      const texts = rows.map((one) => ({ text: one.text, median: demandOf(one.months)?.median ?? -1 })).sort((a, b) => b.median - a.median).slice(0, AI_PHRASES).map(({ text }) => text);
      const answer = await orNoData(askNow({ endpoint: "ai_volume", params: { keywords: texts, location_code: place.countryCode, language_code: place.language }, rhythm: "monthly" }, asker));
      const volumes = answer && readAiVolume(answer);
      return async (tx) => {
        for (const text of texts) {
          const aiVolume = volumes?.get(text) ?? null;
          await tx.update(phrase).set({ aiVolume, aiVolumeState: !volumes ? "not_supported" : aiVolume === null ? "no_data" : "known" }).where(of(text));
        }
      };
    }
    const asked = unit.slice("asked ".length);
    const answer: Answer<"google_results"> = await askNow({ endpoint: "google_results", params: { keyword: asked, location_code: place.locationCode, language_code: place.language, device: "mobile", depth: DEPTH, load_async_ai_overview: false, people_also_ask_click_depth: 2 }, rhythm: "monthly" }, asker);
    const { people_also_ask: block } = readSerp(answer);
    if (block.state === "unknown") throw new StepError("unit", "not_understood");
    const found = block.state === "present" ? block.items.flatMap(({ items }) => (items ?? []).flatMap(({ title }) => (title?.trim() ? [title.trim()] : []))) : [];
    const service = rows.find(({ text }) => text === asked)?.service ?? serviceOf(asked, now.services);
    return async (tx) => void (await addTopics(tx, siteId, place.language, found.map((title) => ({ question: title, source: "people_also_ask", sourceText: title, service: serviceOf(title, now.services) ?? service, callId: answer.callId }))));
  },
};

type Known = Material & { topicId: string | null; /** What a question worded of it takes, when the rules cannot tell about the words. */ scope: Scope | null };
const MOST_MATERIAL = { phrases: 60, questions: 80 };
/** What questions customers sent weigh against those found. */
const FIRST = ["customer", "team", "people_also_ask", "autocomplete", "phrase", "profile"];

/**
 * What the set may be made of: customers' questions first, then the phrases asked most, then the services and the firm
 * itself. Nothing that is not on the working list.
 */
async function materialsOf(siteId: string, now: FirmNow, place: Place | null, known: KnownFirm): Promise<{ materials: Known[]; phrases: (typeof phrase.$inferSelect)[] }> {
  const phrases = place ? await phrasesOf(siteId, place) : [];
  const topics = await db.select().from(topic).where(eq(topic.siteId, siteId)).orderBy(asc(topic.createdAt), asc(topic.id));
  const demand = (text: string) => demandOf(phrases.find((one) => one.text === text)?.months ?? [])?.median ?? null;
  const scopes = new Map(topics.map(({ id, scope }) => [id, scope]));
  const questions = topics.filter(({ scope, source, question: text, service }) => isWorking(scope) && source !== "profile" && source !== "phrase" && text.length <= LONGEST && (!service || now.services.includes(service))).sort((a, b) => FIRST.indexOf(a.source) - FIRST.indexOf(b.source)).slice(0, MOST_MATERIAL.questions);
  // A phrase put together here is a source only when people search for it.
  const asked = current(phrases, now).map((one) => ({ ...one, scope: one.topicId ? (scopes.get(one.topicId) ?? null) : scopeByRules(one.text, "phrase", known), median: demand(one.text) ?? 0 })).filter(({ scope, median, origin }) => isWorking(scope) && (median > 0 || origin === "suggested")).sort((a, b) => b.median - a.median).slice(0, MOST_MATERIAL.phrases);
  return {
    phrases,
    materials: [
      ...questions.map((one): Known => ({ source: one.source, sourceText: one.question, service: one.service, demand: demand(one.sourceText), topicId: one.id, scope: one.scope })),
      ...asked.map((one): Known => ({ source: one.median > 0 ? "phrase" : "autocomplete", sourceText: one.text, service: one.service, demand: one.median || null, topicId: null, scope: one.scope })),
      ...[null, ...now.services].map((service): Known => ({ source: "profile", sourceText: service ?? now.brand, service, demand: null, topicId: null, scope: "kept" })),
    ],
  };
}

const proposeSet: StepDefinition = {
  key: "propose_set",
  needs: ["sort_questions"],
  units: () => ["set"],
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const { firm: now, place } = await start(context);
    const known = await knownFirm(siteId, now.language);
    const { materials, phrases } = await materialsOf(siteId, now, place, known);
    const reading = await wording(materials, now, { siteId, runStepId, unit, signal });
    const topicOf = new Map(materials.flatMap(({ source, sourceText, topicId }) => (topicId ? [[`${source} ${sourceText}`, topicId] as const] : [])));
    const text = [now.brand, ...now.services, now.city ?? ""].join("\n");
    const found = materials.filter(({ source, sourceText }) => sourceText.endsWith("?") && source !== "profile");
    // The model words no question the rules would set aside.
    const worded = (reading ? wordedCandidates(reading, materials, text) : []).filter((one) => !isSetAside(scopeByRules(one.text, "phrase", known)));
    const scopeOf = new Map(materials.map(({ source, sourceText, scope }) => [`${source} ${sourceText}`, scope]));
    const set = compose(
      [
        ...worded,
        ...found.map(({ source, sourceText, service }): Candidate => ({ text: sourceText, basket: "informational", service, source, sourceText })),
        ...fromPatterns(now).map((one): Candidate => ({ ...one, source: "profile", sourceText: one.service ?? now.brand })),
      ],
      now,
    );
    return async (tx) => {
      // Before any question of the bank, as when a person changes the set.
      await lockSets(tx, siteId);
      for (const { source, subject } of reading?.subjects ?? []) {
        const topicId = materials[source - 1]?.topicId;
        if (topicId) await tx.update(topic).set({ subject }).where(and(eq(topic.id, topicId), isNull(topic.subjectBy)));
      }
      const fresh = set.filter(({ source, sourceText }) => !topicOf.has(`${source} ${sourceText}`));
      const added = await addTopics(tx, siteId, now.language, fresh.map((one) => ({ question: one.text, source: one.source, sourceText: one.sourceText, service: one.service, scope: scopeOf.get(`${one.source} ${one.sourceText}`) })));
      const freshId = new Map(fresh.map((one, i) => [one, added[i].id!]));
      for (const [one, id] of freshId) if (one.source !== "profile") await linkPhrase(tx, siteId, one.sourceText, id);

      const [draft] = await tx.select().from(questionSet).where(and(eq(questionSet.siteId, siteId), isNull(questionSet.approvedAt)));
      // What was found is in the bank; a set somebody works on is theirs.
      if (draft?.editedAt) return;
      if (draft) await tx.delete(questionSet).where(eq(questionSet.id, draft.id));
      const [made] = await tx.insert(questionSet).values({ siteId, runId, version: draft?.version ?? (await nextVersion(tx, siteId)), wordedBy: set.some((one) => worded.includes(one)) ? "model" : "patterns" }).returning();
      if (!set.length) return;
      await tx.insert(question).values(set.map((one, i) => {
        return { ...one, questionSetId: made.id, position: i + 1, topicId: topicOf.get(`${one.source} ${one.sourceText}`) ?? freshId.get(one)!, demand: demandFor(one, phrases) };
      }));
    };
  },
};

/** Null: no model is connected, or it gave nothing usable. The set is made of patterns then, and says so. At the limit of the run it waits. */
async function wording(materials: Material[], now: FirmNow, asker: Parameters<typeof ask>[1]) {
  try {
    return (await ask(wordingQuestion(materials, now), asker)).result;
  } catch (error) {
    if (error instanceof StepError && error.kind !== "later" && error.kind !== "retry" && error.code !== "site_gone" && error.code !== AT_LIMIT) return null;
    throw error;
  }
}

export const QUESTION_STEPS: StepDefinition[] = [readSuggested, readDemand, readQuestions, sortQuestions(["read_questions"]), proposeSet];
