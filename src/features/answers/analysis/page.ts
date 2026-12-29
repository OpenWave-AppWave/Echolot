import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { isOwn, type Own } from "@/lib/own-address";
import { loose } from "@/lib/text";
import type { SourceType } from "@/platform/db/answer-kinds";
import { db } from "@/platform/db/client";
import { mentionData, run, runStep, sourceDomain } from "@/platform/db/schema";
import { lastMeasured, type Measured } from "../reports";
import { isOpen } from "./checked";
import { FIGURES, type FigureName, figure, type Fraction, isRepeated, needsRepetitions, noiseOf, ONLY, partsOf, rankBasis, vacancies } from "./figures";
import { type AnswerNow, type Report, reportOf, type StatementNow } from "./judged";
import { hostsOf } from "./material";
import { type Side, sideOf } from "./outcome";
import { MENTIONED } from "./steps";
import { versionOf } from "./versions";
import { rereadsOf } from "./zero";

/** `few`: a buying question has not got its three answers yet. `none`: nothing to count. `apart`: it is not counted on this side. `rank`: too few answers to speak of a place. */
export type Value = ({ state: "known"; fraction: Fraction; noise: number | null; decided: number; /** Answers to these questions that are left out, as nobody can tell whose name stands in them. */ unclear: number } | { state: "rank"; fraction: Fraction; cited: number; platforms: number } | { state: "few" | "none" | "apart" }) & { /** Statements about the firm that are left out: they were not compared with the whole register. */ unconfirmed?: number };

const LEAVES_OUT: Partial<Record<FigureName, AnswerNow["basket"]>> = { brand_presence: "brand", buying_presence: "buying", answers_recommended: "buying", answers_first: "buying" };

function valueOf(name: FigureName, side: Side, { answers }: Report, isZero: boolean): Value {
  if ((ONLY[name] ?? side) !== side) return { state: "apart" };
  const here = answers.filter(({ basis }) => sideOf(basis) === side);
  const fraction = figure(name, here, side);
  const open = name === "facts_correct" ? here.filter(({ outcome }) => outcome.standing === "ours").flatMap(({ statements }) => statements).filter(isOpen).length : 0;
  const left = open ? { unconfirmed: open } : {};
  if (!fraction.of) return { state: "none", ...left };
  if (needsRepetitions(name) && !isRepeated(name, here)) return { state: "few" };
  if (name === "answers_first") {
    const { isEnough, cited, platforms } = rankBasis(partsOf(name, here, side));
    if (!isEnough) return { state: "rank", fraction, cited, platforms };
  }
  // Counted from the stored answers each time, so that no correction leaves an old one behind.
  const noise = isZero ? noiseOf(name, here, side) : null;
  return { state: "known", ...left, fraction, noise: noise && noise.spread, decided: name === "facts_correct" ? here.flatMap(({ verdicts }) => verdicts).filter(({ verdict, decided }) => decided && verdict !== null && verdict !== "collision").length : 0, unclear: here.filter(({ basket, outcome }) => basket === LEAVES_OUT[name] && outcome.standing === "uncertain").length };
}

/** The same thing said in several answers, as one row that a person judges once. */
export type Claim = Omit<StatementNow, "key"> & { id: string; in: { answerId: string; key: string }[]; platforms: AnswerNow["platform"][] };
const URGENCY = ["invented", "stale", "collision", "incomplete", null, "correct"] as const;
function claimsOf(answers: AnswerNow[]): Claim[] {
  const said = answers.flatMap(({ id, platform, statements, outcome }) => (outcome.standing === "collision" || outcome.standing === "absent" ? [] : statements.filter(({ unchecked }) => unchecked !== "not_ours").map((one) => ({ ...one, answerId: id, platform }))));
  const alike = Map.groupBy(said, (one) => [one.type, loose(one.value), one.verdict, one.unchecked, one.known ? `${one.known.subject} ${one.known.value}` : loose(one.quote), one.decided?.by].join("|"));
  return [...alike].map(([id, of]) => ({ ...of[0], id, in: of.map(({ answerId, key }) => ({ answerId, key })), platforms: [...new Set(of.map(({ platform }) => platform))] })).sort((a, b) => Number(!!a.decided) - Number(!!b.decided) || URGENCY.indexOf(a.verdict) - URGENCY.indexOf(b.verdict) || b.in.length - a.in.length);
}

type Domain = { host: string; type: SourceType | null; typedBy: (typeof sourceDomain.$inferSelect)["typedBy"] | null; /** One of the competitors a person confirmed. */ rival: string | null; answers: number; named: number; /** Answers of these that were read and show whose name stands in them. */ placed: number };
/** The answers to buying questions that searched, by each website of others that they rest on. */
export function restingOn(answers: AnswerNow[], own: Own) {
  const buying = answers.filter(({ basket, basis, outcome }) => basket === "buying" && sideOf(basis) === "searched" && outcome.standing !== "refused");
  const pairs = buying.flatMap((one) => [...new Set(one.sources.filter(({ cited, url }) => cited && !isOwn(url, own)).map(({ host }) => host))].map((host) => ({ host, one })));
  return { buying, by: Map.groupBy(pairs, ({ host }) => host) };
}
/** Of answers to buying questions: those that name the firm, of those that were read and show whose name stands in them. */
export const presenceIn = (of: { one: AnswerNow }[]): Fraction => ({ hits: of.filter(({ one }) => one.outcome.standing === "ours").length, of: of.filter(({ one: { outcome } }) => outcome.standing !== "unread" && outcome.standing !== "uncertain").length });

/** What the answers to buying questions rest on, and how often the firm is named in those that rest on it. */
async function domainsOf({ answers, us }: Report) {
  const { buying, by } = restingOn(answers, us.own);
  const typed = by.size ? await db.select().from(sourceDomain).where(inArray(sourceDomain.host, [...by.keys()])) : [];
  const all = [...by].map(([host, of]): Domain => {
    const known = typed.find((one) => one.host === host);
    const rival = us.rivals.find((one) => hostsOf(one).some((its) => host === its || host.endsWith(`.${its}`)))?.name ?? null;
    const { hits: named, of: placed } = presenceIn(of);
    return { host, type: rival ? "competitor" : (known?.type ?? null), typedBy: known?.typedBy ?? null, rival, answers: of.length, named, placed };
  }).sort((a, b) => b.answers - a.answers || a.host.localeCompare(b.host));
  return { all, untyped: all.filter(({ type }) => !type).length, own: { cited: buying.filter(({ outcome }) => outcome.cited).length, found: buying.filter(({ outcome }) => outcome.found).length, of: buying.length }, /** The answers these are counted from, each with the domains it names. */ rows: buying.map((one) => ({ one, hosts: [...(one.outcome.cited ? [us.host] : []), ...new Set(one.sources.flatMap(({ cited, url, host }) => (cited && !isOwn(url, us.own) ? [host] : [])))] })) };
}

/** The newest answer of the provider's database to each part, whichever run asked, or what this run was told. */
export async function mentionsOf(siteId: string, runId?: string) {
  const [last] = await db.select({ runId: mentionData.runId }).from(mentionData).innerJoin(run, eq(run.id, mentionData.runId)).where(and(eq(run.siteId, siteId), runId ? eq(run.id, runId) : undefined)).orderBy(desc(run.createdAt)).limit(1);
  const rows = last ? await db.select().from(mentionData).where(eq(mentionData.runId, last.runId)).orderBy(asc(mentionData.part)) : [];
  return rows.flatMap(({ part, value, at }) => {
    const read = MENTIONED.safeParse(value).data;
    return read ? [{ part, at, ...read }] : [];
  });
}
export type Mention = Awaited<ReturnType<typeof mentionsOf>>[number];

// Next to nobody a share is always the whole.
const figuresOf = (report: Report, isZero: boolean) => FIGURES.filter((name) => name !== "share_of_voice" || report.rivals.length).map((name) => ({ name, searched: valueOf(name, "searched", report, isZero), memory: valueOf(name, "memory", report, isZero) }));

/** The two readings of a point zero that was read again, the first one before the one in force, and the day of the facts both rest on. Null: there is one. */
export async function zeroVersions(siteId: string, runId: string) {
  if (!(await rereadsOf(siteId, runId)).size) return null;
  const now = await reportOf(siteId, runId, true);
  if (!now?.isReread || !now.chosen) return null;
  const before = await reportOf(siteId, runId, true, true);
  // The same model again, for what was missing or after another one, is no second version.
  if (!before?.chosen || versionOf(before.chosen.version) === versionOf(now.chosen.version)) return null;
  return { at: new Date(before.chosen.at), versions: [{ chosen: before.chosen, figures: figuresOf(before, true) }, { chosen: now.chosen, figures: figuresOf(now, true) }] };
}

/**
 * Everything the screen "what the assistants say" shows. Null: nothing was measured, or the profile is not confirmed.
 * `runId`: of this measurement alone, whatever ran after it.
 */
export async function analysisOf(siteId: string, runId?: string) {
  const measured = await lastMeasured(siteId, runId);
  const report = measured && (await reportOf(siteId, measured.run.id, !!runId));
  if (!measured || !report) return null;
  const [reader] = await db.select().from(run).where(and(eq(run.siteId, siteId), eq(run.kind, "analysis"))).orderBy(desc(run.createdAt)).limit(1);
  const last = !runId && reader && reader.createdAt > measured.run.createdAt ? reader : null;
  const [steps, domains, mentions] = await Promise.all([
    last ? db.select().from(runStep).where(eq(runStep.runId, last.id)).orderBy(asc(runStep.position)) : measured.steps,
    domainsOf(report),
    mentionsOf(siteId, runId),
  ]);
  const { answers } = report;
  const now = last ?? measured.run;
  const isZero = measured.run.kind === "point_zero";
  return {
    measured, report, steps, domains, mentions,
    status: now.status,
    works: ["queued", "running", "waiting"].includes(now.status),
    figures: figuresOf(report, isZero),
    claims: claimsOf(answers),
    vacant: vacancies(answers.filter(({ basis }) => sideOf(basis) === "searched")),
  };
}
export type Analysis = NonNullable<Awaited<ReturnType<typeof analysisOf>>>;

/** One field of the table: the answers of a platform to a question, with what is missing of what was to be asked. */
export function cellOf(answers: AnswerNow[], measured: Measured, questionId: string, platform: AnswerNow["platform"]) {
  const here = answers.filter((one) => one.questionId === questionId && one.platform === platform);
  // Said without a search on a platform that searches: it is noted beside the count, as no figure of the searched side counts it.
  const isAside = ({ basis }: AnswerNow) => basis === "memory" && !platform.endsWith("_memory");
  const plain = here.filter((one) => !isAside(one) && !["unread", "refused", "uncertain"].includes(one.outcome.standing));
  const missing = measured.platforms.find((one) => one.platform === platform)?.missing.filter(({ id }) => id === questionId).length ?? 0;
  const none = measured.platforms.find((one) => one.platform === platform)?.none.filter((id) => id === questionId).length ?? 0;
  const count = (standing: AnswerNow["outcome"]["standing"]) => here.filter(({ outcome }) => outcome.standing === standing).length;
  const isHit = ({ basket, outcome }: AnswerNow) => (basket === "brand" ? outcome.described : outcome.recommended);
  return { here, hits: plain.filter(isHit).length, of: plain.length, missing, none, unread: count("unread"), refused: count("refused"), uncertain: count("uncertain"), memory: here.filter(isAside).length };
}
