import { and, desc, eq, inArray, or } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { figure, reportOf, vacancies, versionOf, wrongIn } from "@/features/answers/server";
import { type Check, inBingSince, judgedRun, seenBy } from "@/features/site-audit/server";
import { isOwn } from "@/lib/own-address";
import { BING_HOLDS_MS, type BingPage, bingPagesOf, bingState } from "@/platform/db/bing-pages";
import { db, type Tx } from "@/platform/db/client";
import { waitingReviews } from "@/platform/db/listing";
import { finding, firm, page, question, questionSet, run, runPlatform, runScore, site, sourceDomain, task, taskDecision, topic } from "@/platform/db/schema";
import { isSetAside } from "@/platform/db/question-kinds";
import { GATE_METRICS, type GateInput, gateOf, type MetricExcuse } from "./gate";
import { type BING_CODES, isOfGroup } from "./matters";
import { causeOf, fateOf, type Finding, matched, placeOf, type Now, type Proposal, proposalsOf, symptomsOf, type UnansweredTopic } from "./proposals";
import { articlesToImprove } from "@/platform/db/articles";
import { linkReasons, placesSeen } from "./links";
import { rivalReasons, rivalsKnown } from "./rivals";
import { READING_VERSION, RULES_VERSION, stagesOf } from "./rubric";
import { bottleneckOf, scoreOf } from "./score";

// One derivation of a run: its score, and the work that follows from it. Everything is counted from what is stored.

/** The measurements that advise: the tasks follow the newest of them that has ended. A trial advises nothing. */
export const ADVISING = ["point_zero", "cycle"] as const;
const isAdvising = (kind: string) => (ADVISING as readonly string[]).includes(kind);

/** The register of facts belongs to the feature of the sites, which this one may not import: the worker passes it in. */
export type Deps = { registerOf(siteId: string): Promise<{ isBuilt: boolean; findings: (typeof finding.$inferSelect)[] }> };

/** A page Bing does not know, or was refused, as a finding: the answer of Bing is its proof. */
const ofBing = ({ address, code, status, readAt, rawResponseId }: BingPage & { code: (typeof BING_CODES)[number] | null }): Finding[] =>
  code ? [{ code, stage: 1, strength: "medium", receiver: "task", details: { routes: [address], ...(code === "bing_page_refused" && { answered: status }) }, evidence: "confirmed", tool: "bing_url_info", measuredAt: readAt, rawResponseId, confirmedBy: null }] : [];

/** Reviews that wait, as one finding: the reading of them is its proof. */
const ofReviews = ({ all, low, readAt, rawResponseId }: NonNullable<Awaited<ReturnType<typeof waitingReviews>>>): Finding[] =>
  all ? [{ code: low ? "reviews_unanswered_low" : "reviews_unanswered", stage: 2, strength: low ? "strong" : "medium", receiver: "task", details: { waiting: all, low }, evidence: "confirmed", tool: "google_reviews", measuredAt: readAt, rawResponseId, confirmedBy: null }] : [];
/** After four missed weeks a reading says nothing any more: its task leaves. */
const REVIEWS_HOLD_MS = 35 * 86_400_000;

async function derive(siteId: string, runId: string, { registerOf }: Deps) {
  const [[about], [own]] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    db.select().from(run).where(eq(run.id, runId)),
  ]);
  if (!about || !own) return null;
  const { businessType } = about;
  const [report, register, pages, firms, stored, asked, [set], questions, bing, seen, scopes, reviews, rivals, places, articles] = await Promise.all([
    // Results are compared with each other, so a later reading moves none of them.
    reportOf(siteId, runId, isAdvising(own.kind)),
    registerOf(siteId),
    db.select({ id: page.id, address: page.address }).from(page).where(eq(page.siteId, siteId)),
    db.select({ host: firm.host, alsoHosts: firm.alsoHosts }).from(firm).where(eq(firm.siteId, siteId)),
    db.select().from(finding).where(and(eq(finding.runId, runId), eq(finding.receiver, "task"))),
    db.select({ platform: runPlatform.platform }).from(runPlatform).where(and(eq(runPlatform.runId, runId), eq(runPlatform.state, "ready"))),
    own.questionSetId ? db.select().from(questionSet).where(eq(questionSet.id, own.questionSetId)) : [],
    own.questionSetId ? db.select().from(question).where(eq(question.questionSetId, own.questionSetId)) : [],
    bingPagesOf(siteId),
    seenBy(siteId, runId),
    db.select({ id: topic.id, scope: topic.scope, question: topic.question }).from(topic).where(eq(topic.siteId, siteId)),
    waitingReviews(siteId),
    rivalsKnown(siteId, own.createdAt),
    placesSeen(siteId),
    articlesToImprove(siteId),
  ]);
  const answers = report?.answers ?? [];
  // Members may have corrected a statement or the register since the run held them against the pages.
  const { judged, content } = await judgedRun(siteId, runId, businessType, { said: wrongIn(answers), disagreements: register.isBuilt ? register.findings.length : null });
  const hosts = [...new Set(answers.flatMap(({ sources }) => sources.flatMap(({ cited, host, url }) => (cited && !isOwn(url, report!.us.own) ? [host] : []))))];
  const typed = hosts.length ? await db.select().from(sourceDomain).where(inArray(sourceDomain.host, hosts)) : [];
  // Without a kind it was looked at all the same, and nobody can tell.
  const types = new Map([...typed.map(({ host, type }) => [host, type] as const), ...firms.flatMap(({ host, alsoHosts }) => [...(host ? [host] : []), ...alsoHosts].map((its) => [its, "competitor"] as const))]);

  const stages = stagesOf(judged);
  const checks = [judged.index, judged.candidate, judged.access, judged.understanding, judged.citation].flatMap((one): Check<string>[] => one?.checks ?? []);
  const refused = ["robots_blocks_bot", "bot_refused"].map((code) => judged.access?.checks.find((one) => one.code === code)?.state);
  // A question that is set aside makes no work: neither by itself nor through the answers to it.
  const asideTopics = new Set(scopes.filter(({ scope }) => isSetAside(scope)).map(({ id }) => id));
  const asideQuestions = new Set(questions.filter(({ topicId }) => topicId && asideTopics.has(topicId)).map(({ id }) => id));
  const asideAnswers = new Set(answers.filter(({ questionId }) => asideQuestions.has(questionId)).map(({ id }) => id));
  const symptoms = report ? symptomsOf({ us: report.us, answers: answers.filter(({ id }) => !asideAnswers.has(id)) }, types, refused.includes("wrong") || judged.access?.checks.some(({ code, state }) => code === "real_bot_access" && state === "wrong") ? true : refused.every((state) => state === "good") ? false : null) : [];
  const vacant = new Map(vacancies(answers).map(({ questionId, hits, of }) => [questionId, { hits, of }]));
  const topics: UnansweredTopic[] = (content?.topics ?? []).map((one) => {
    const its = questions.find(({ topicId }) => topicId === one.id);
    return { id: one.id, question: one.question, state: one.state, missing: one.missing, demand: its?.demand?.median ?? null, vacant: (its && vacant.get(its.id)) || null, at: own.createdAt };
  });
  // A finding was written when the run was judged. A correction since then may have taken it away, or a part of it.
  const found = stored.flatMap((one) => {
    const now = checks.find(({ code }) => code === one.code);
    if (now && now.state !== "wrong" && now.state !== "maybe") return [];
    return now && one.code === "answer_from_page" ? [{ ...one, details: { ...now.details, routes: now.routes }, evidence: now.state === "maybe" ? ("hypothesis" as const) : one.evidence }] : [one];
  });
  // A word of Bing that nobody has renewed, after a disconnect or a lost key, says nothing any more: its task leaves.
  // Nor does one against which Bing or Copilot showed the page since, or its bot was served it.
  const inBing = bing.flatMap((one) => (one.readAt ? [{ ...one, code: Date.now() - one.readAt.getTime() < BING_HOLDS_MS && !(seen && inBingSince(seen, one.address, one.readAt).length) ? (({ unknown: "bing_page_unknown", refused: "bing_page_refused" } as const)[bingState(one) as "unknown"] ?? null) : null }] : []));
  const waiting = reviews && Date.now() - reviews.readAt.getTime() < REVIEWS_HOLD_MS ? ofReviews(reviews) : [];
  const states = new Map(topics.map(({ id, state }) => [id, state]));
  const working = new Map(scopes.filter(({ id }) => !asideTopics.has(id)).map(({ id, question: words }) => [id, { question: words, state: states.get(id) ?? null }]));
  const proposals = proposalsOf({ findings: [...found, ...register.findings, ...inBing.flatMap(ofBing), ...waiting], symptoms, topics, rivals: rivalReasons(rivals, working), links: linkReasons(places, (url) => placeOf(url, about.host)), articles }, { host: about.host, services: about.services, pageIds: new Map(pages.map(({ id, address }) => [address, id])), at: own.createdAt });

  const answeredAt = answers.reduce<Date | null>((latest, one) => (!latest || one.answeredAt > latest ? one.answeredAt : latest), null);
  const parameters = answers.length ? { country: about.country, language: about.language, platforms: [...new Set(answers.map(({ platform }) => platform))] } : null;
  const excuses: Partial<Record<(typeof GATE_METRICS)[number], MetricExcuse>> = {
    ...(!report?.rivals.length && { share_of_voice: "no_competitors" }),
    ...(!answers.some(({ verdicts }) => verdicts.length) && { facts_correct: "no_statements" }),
    ...(!answers.some(({ titles }) => titles.length) && { titles_fresh: "nothing_cited" }),
    ...(!asked.some(({ platform }) => platform.endsWith("_memory")) && { models_remember: "not_supported" }),
    ...(questions.length && !questions.some(({ basket }) => basket === "brand") && { brand_presence: "no_such_questions", models_remember: "no_such_questions" }),
  };
  const read = answers.filter(({ outcome }) => outcome.standing !== "unread");
  const notChecked = checks.filter(({ state }) => state === "unknown" || state === "access").map(({ code }) => code);
  const gate = gateOf({
    stages,
    metrics: Object.fromEntries(GATE_METRICS.map((name) => [name, { of: figure(name, answers, name === "models_remember" ? "memory" : "searched").of, at: answeredAt, parameters, excuse: excuses[name] ?? null }])) as GateInput["metrics"],
    answers: { valid: answers.length, read: read.length },
    sources: report ? { all: hosts.length, untyped: hosts.filter((host) => !types.has(host)).length } : null,
    tasks: proposals,
    notChecked,
    claims: [...found, ...register.findings],
    questions: set ? { approvedAt: set.approvedAt, count: questions.length } : null,
  });
  const bottleneck = bottleneckOf(stages);
  return {
    about,
    isKept: isAdvising(own.kind),
    readBy: report?.readBy ?? new Set<string>(),
    result: { rulesVersion: RULES_VERSION, score: scoreOf(stages, businessType), bottleneck: bottleneck.state === "known" ? bottleneck.stage : null, stages, gate, inputs: { businessType, questionSet: set?.version ?? null, citedOn: new Set(answers.filter(({ outcome }) => outcome.cited).map(({ platform }) => platform)).size, notChecked, isRead: read.length > 0, /** Whether stage 1 could look into Bing: a source that came later is a new one when two results are compared. */ bing: !!judged.index?.checks.some(({ code, state }) => code === "bing_current" && state !== "access"), /** The model and the instructions that read the answers, null when nobody did: results of two readers are not compared. */ reader: report?.chosen ? versionOf(report.chosen.version) : null, /** Only when point zero was read again: what every result stored before says stays the same. */ ...(report?.isReread && { readWith: report.chosen?.version }) } },
    proposals,
    now: { checks, aside: { topics: asideTopics, answers: asideAnswers }, topics: states, symptoms, isRegisterRead: register.isBuilt, areReviewsRead: !!reviews, bing: new Map(inBing.map(({ address, code }) => [address, code])), proposals },
  };
}

/** Scores a run and, when it is the newest that advises, brings the tasks up to date: nothing is advised before point zero. Returns what to store. `rereadBy`: another run read its answers again, and point zero or a cycle keeps the score it has unless it waited for one of those readings. */
export async function scoring(siteId: string, runId: string, deps: Deps, rereadBy?: string): Promise<((tx: Tx) => Promise<void>) | null> {
  const began = new Date();
  const derived = await derive(siteId, runId, deps);
  if (!derived) return null;
  const { about, isKept, readBy, result, proposals, now } = derived;
  return async (tx) => {
    // Two steps of one site never weave their tasks together.
    // Not "for update": who holds the run and writes a finding needs the key of the site, and would wait for us as we wait.
    await tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");
    // A count of this run that began later has seen more, also when it was stored first.
    const [counted] = await tx.select({ scoredFrom: run.scoredFrom }).from(run).where(eq(run.id, runId));
    if (!counted || (counted.scoredFrom && counted.scoredFrom > began)) return;
    await tx.update(run).set({ scoredFrom: began }).where(eq(run.id, runId));
    // Read under the lock: another step may have scored this run while this one counted.
    const [before] = await tx.select().from(runScore).where(eq(runScore.runId, runId)).orderBy(desc(runScore.version)).limit(1);
    const same = before && before.rulesVersion === result.rulesVersion && isDeepStrictEqual([before.score, before.bottleneck, before.stages, before.gate, before.inputs], JSON.parse(JSON.stringify([result.score, result.bottleneck, result.stages, result.gate, result.inputs])));
    const isReadAnew = !isDeepStrictEqual(before?.inputs.readWith, result.inputs.readWith);
    // One that was counted from a reading keeps that score, whoever reads its answers again. Only a reading that stands in for one of its own changes it, or a whole one that a person asked for.
    if (!same && !(rereadBy && isKept && !isReadAnew && before?.inputs.isRead && !readBy.has(rereadBy))) await tx.insert(runScore).values({ siteId, runId, version: (before?.version ?? 0) + 1, ...result });
    // A cycle that still runs or failed takes the tasks away from nobody; at its own last step it counts already.
    const [newest] = await tx.select({ id: run.id }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...ADVISING]), or(eq(run.id, runId), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"])))).orderBy(desc(run.createdAt)).limit(1);
    const isCorrection = !!before && before.rulesVersion < READING_VERSION;
    if (newest?.id === runId) await keep(tx, siteId, runId, about.services, proposals, { ...now, isCorrection });
  };
}

async function keep(tx: Tx, siteId: string, runId: string, services: string[], proposals: Proposal[], now: Now) {
  const stored = await tx.select().from(task).where(eq(task.siteId, siteId)).for("update");
  const pairs = matched(stored, proposals, services);
  for (const { proposal, stored: known, place } of pairs) {
    if (!known) {
      await tx.insert(task).values({ ...proposal, siteId, lastRunId: runId }).onConflictDoNothing();
      continue;
    }
    const fate = fateOf(known, proposal, now);
    if (fate === "kept") continue;
    // What a member chose stands beside what was measured.
    const chosen = known.reasons.filter((one) => isOfGroup(one.code) && !now.aside.topics.has(`${one.details.topicId}`));
    await tx.update(task).set({ ...proposal, reasons: [...proposal.reasons, ...chosen], isGuess: proposal.isGuess && !chosen.length, place, lastRunId: runId, goneAt: null, ...(fate === "reopened" && { state: "open" as const, doneHow: null, doneAt: null }) }).where(eq(task.id, known.id));
    if (fate === "reopened") await tx.insert(taskDecision).values({ taskId: known.id, kind: "reopened" });
  }
  const taken = new Set(pairs.flatMap(({ stored: known }) => known?.id ?? []));
  const left = stored.filter((one) => !taken.has(one.id) && !one.goneAt).map((one) => ({ one, id: one.id, fate: fateOf(one, null, now) })).filter(({ fate }) => fate !== "kept");
  if (!left.length) return;
  // The history says when it was withdrawn: the same moment as the one it left at.
  const at = new Date();
  await tx.update(task).set({ goneAt: at, lastRunId: runId }).where(inArray(task.id, left.map(({ id }) => id)));
  const withdrawn = left.filter(({ fate }) => fate === "withdrawn");
  if (withdrawn.length) await tx.insert(taskDecision).values(withdrawn.map(({ one }) => ({ taskId: one.id, kind: "withdrawn" as const, reason: causeOf(one, now), at })));
}
