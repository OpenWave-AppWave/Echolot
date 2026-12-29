import { and, eq } from "drizzle-orm";
import type { Compare, Compared, FigureMoved, Fraction, Moved, NewWrong, Side } from "@/lib/comparison";
import { isOwn, pageOf } from "@/lib/own-address";
import { questionKey } from "@/lib/phrases";
import { loose, numbersIn } from "@/lib/text";
import { db } from "@/platform/db/client";
import { kept } from "@/platform/db/kept";
import { comparedRuns } from "@/platform/db/measured-runs";
import { answer, question, runPlatform } from "@/platform/db/schema";
import { answersVersion } from "./data-version";
import { figure, type FigureName, FIGURES, isRepeated, needsRepetitions, noiseOf, ONLY, partsOf, rankBasis } from "./figures";
import { type AnswerNow, reportOf, type StatementNow } from "./judged";
import { usOf } from "./material";
import { citedBy, sideOf } from "./outcome";
import { mentionsOf, presenceIn, restingOn } from "./page";
import { versionOf } from "./versions";

type Basis = FigureMoved["basis"];
/** An answer with the question it belongs to in every measurement. `pair`: that question on its platform, asked from the same place in the same language. */
type One = AnswerNow & { key: string; pair: string; topicId: string | null };
/** `version`: null when nobody read the answers. */
type Measured = { version: string | null; own: NonNullable<Awaited<ReturnType<typeof reportOf>>>["us"]["own"]; rivals: { id: string; name: string }[]; /** The chosen competitors, as one key: two measurements with another list have no common share. */ list: string; answers: One[]; read: Set<string> };

/** One measurement as its own run read it, with the competitors of its own time or with those of today. */
async function measuredBy(siteId: string, runId: string, isListNow = false): Promise<Measured> {
  const [report, asked] = await Promise.all([
    reportOf(siteId, runId, true, false, isListNow),
    db.select({ id: answer.id, country: answer.country, city: answer.city, language: answer.language, topicId: question.topicId }).from(answer).innerJoin(question, eq(question.id, answer.questionId)).where(and(eq(answer.runId, runId), eq(answer.siteId, siteId))),
  ]);
  const about = new Map(asked.map((one) => [one.id, one]));
  const answers = (report?.answers ?? []).flatMap((one): One[] => {
    const at = about.get(one.id);
    if (!at) return [];
    const key = questionKey(one.question) || loose(one.question);
    return [{ ...one, key, topicId: at.topicId, pair: JSON.stringify([one.basket, key, one.platform, at.country, at.city, at.language]) }];
  });
  const read = new Set(answers.flatMap(({ pair, outcome }) => (outcome.standing === "unread" ? [] : [pair])));
  return { version: report?.chosen && read.size ? versionOf(report.chosen.version) : null, own: report?.us.own ?? [], rivals: report?.rivals ?? [], list: (report?.us.rivals ?? []).map(({ id }) => id).sort().join(" "), answers, read };
}

const share = ({ hits, of }: Fraction) => hits / of;
function wordOf(then: Fraction, now: Fraction, noise: number): Side {
  const difference = share(now) - share(then);
  // Shares are fractions of small counts: one third taken from two thirds is not exactly one third.
  if (Math.abs(difference) <= noise + 1e-9) return "same";
  return difference > 0 ? "better" : "worse";
}

/** Figures that add up baskets. Point zero asks about the firm three times and a cycle once, so without the same answers on both sides the mix would move them. */
const MIXED: FigureName[] = ["own_cited", "facts_correct", "titles_fresh", "models_remember"];

type Sides = { then: One[]; now: One[]; /** Point zero, from which the noise is counted. */ zero: One[] };
function movedOf(name: FigureName, basis: Basis, sides: Sides): Moved {
  let { then, now, zero } = sides;
  if (MIXED.includes(name)) {
    const timesOf = (all: One[]) => new Set(all.map(({ pair, repetition }) => `${pair} ${repetition}`));
    const [before, after] = [timesOf(then), timesOf(now)];
    [then, now] = [then.filter(({ pair, repetition }) => after.has(`${pair} ${repetition}`)), now.filter(({ pair, repetition }) => before.has(`${pair} ${repetition}`))];
    // The noise of the same mix: a pair weighs as much as it has answers here.
    const weights = Map.groupBy(then, ({ pair }) => pair);
    zero = zero.flatMap((one) => (weights.get(one.pair) ?? []).map(() => one));
  }
  const [before, after] = [figure(name, then, basis), figure(name, now, basis)];
  const noise = noiseOf(name, zero, basis)?.spread ?? null;
  // The same needs as where the figure stands alone.
  const isEnough = [then, now].every((all) => (!needsRepetitions(name) || isRepeated(name, all.filter((one) => sideOf(one.basis) === basis))) && (name !== "answers_first" || rankBasis(partsOf(name, all, basis)).isEnough));
  // That nobody is recommended is a free place, neither good nor bad for the firm.
  const isSaid = noise !== null && before.of > 0 && after.of > 0 && isEnough && name !== "answers_vacant";
  return { then: before, now: after, noise, side: isSaid ? wordOf(before, after, noise) : null };
}
const figuresOf = (sides: Sides, hasRivals: boolean, isOtherList: boolean) =>
  FIGURES.filter((name) => name !== "share_of_voice" || hasRivals).flatMap((metric) =>
    (["searched", "memory"] as const).flatMap((basis): FigureMoved[] => {
      if ((ONLY[metric] ?? basis) !== basis) return [];
      const moved = movedOf(metric, basis, sides);
      return moved.then.of || moved.now.of ? [{ metric, basis, ...moved, ...(metric === "share_of_voice" && isOtherList && { side: null, isOtherList }) }] : [];
    }),
  );

/** A firm that the answers of one measurement prove to be a competitor is one in all of them, or a share would move without any answer. */
const withRivals = (answers: One[], rivals: ReadonlySet<string>) => answers.map((one) => ({ ...one, rivals: [...new Set([...one.rivals, ...one.outcome.list.map(loose).filter((id) => rivals.has(id))])] }));

const statementsIn = (answers: One[]) => answers.flatMap((one) => (one.outcome.standing === "ours" ? one.statements.filter(({ priceOf }) => !priceOf || priceOf === "firm").map((said) => ({ one, said })) : []));
const saidIn = ({ type, value }: StatementNow) => `${type} ${(type === "price" && numbersIn(value).join(" ")) || loose(value)}`;
const subjectIn = ({ known }: StatementNow) => loose(known?.subject ?? "");
/** Wrong now, and not said before. What was said then and could not be judged is not known to be new, and a person's word about it holds. */
function newWrong(then: One[], now: One[]): NewWrong[] {
  const before = statementsIn(then).filter(({ said }) => said.verdict !== "collision" && (said.verdict !== "correct" || said.decided));
  const isOld = (said: StatementNow) => before.some(({ said: old }) => saidIn(old) === saidIn(said) && (!subjectIn(old) || !subjectIn(said) || subjectIn(old) === subjectIn(said)));
  const found = statementsIn(now).filter(({ said }) => (said.verdict === "stale" || said.verdict === "invented") && !isOld(said));
  const rows = found.map(({ one, said }): NewWrong => ({ key: `${saidIn(said)} ${subjectIn(said)}`.trim(), answerId: one.id, platform: one.platform, question: one.question, quote: said.quote, value: said.value, known: said.known?.value ?? null, at: one.answeredAt, pairs: [one.pair] }));
  return [...Map.groupBy(rows, ({ key }) => key).values()].map((of) => ({ ...of[0], pairs: [...new Set(of.flatMap(({ pairs }) => pairs))] }));
}

/** In the provider's database: how often it holds the name of the firm. What it does not have is not zero. */
async function namedIn(siteId: string, runId: string) {
  const labels: Record<string, string> = { "named google": "Google", "named chat_gpt": "ChatGPT" };
  return new Map((await mentionsOf(siteId, runId)).flatMap((one) => (labels[one.part] && one.state === "found" ? [[`${one.about} (${labels[one.part]})`, one.rows.reduce((sum, { mentions }) => sum + mentions, 0)] as const] : [])));
}
const modelsOf = async (runId: string) => new Map((await db.select({ platform: runPlatform.platform, model: runPlatform.model }).from(runPlatform).where(eq(runPlatform.runId, runId))).flatMap(({ platform, model }) => (model ? [[platform, model] as const] : [])));

/** Two measurements side by side, the later one against the earlier. */
export const compare: Compare = async (siteId, base, run) => comparisons(`${siteId} ${base} ${run}`, await answersVersion(siteId), () => compared(siteId, base, run));
const comparisons = kept<Compared>(100);
async function compared(siteId: string, base: string, run: string): Promise<Compared> {
  const zeroId = (await comparedRuns(siteId))?.zero.id;
  const ids = [...new Set([base, run, ...(zeroId ? [zeroId] : [])])];
  const read = new Map(await Promise.all(ids.map(async (id) => [id, await measuredBy(siteId, id)] as const)));
  const [before, after, zero] = [read.get(base)!, read.get(run)!, zeroId ? read.get(zeroId)! : null];
  if (!before.version || !after.version) return { state: "unread" };
  if (before.version !== after.version) return { state: "reading_differs" };
  const shared = before.read.intersection(after.read);
  if (!shared.size) return { state: "nothing_shared" };

  const rivals = new Set([...before.rivals, ...after.rivals].map(({ id }) => id));
  const isOtherList = before.list !== after.list;
  const hasRivals = isOtherList ? before.rivals.length > 0 && after.rivals.length > 0 : rivals.size > 0;
  const within = ({ answers, list }: Measured) => {
    const its = answers.filter(({ pair }) => shared.has(pair));
    // Under another list a chosen firm may be a proven one, and would count twice.
    return isOtherList || list !== after.list ? its : withRivals(its, rivals);
  };
  // What another model read says nothing about the noise of these.
  const sides: Sides = { then: within(before), now: within(after), zero: zero?.version === after.version ? within(zero) : [] };
  const levelOf = (name: FigureName) => movedOf(name, "searched", sides);
  const questions = [...Map.groupBy(sides.now, ({ key }) => key)].map(([key, of]) => {
    const its = (all: One[]) => all.filter((one) => one.key === key);
    return { key, question: of[0].question, topicId: of[0].topicId, figures: figuresOf({ then: its(sides.then), now: of, zero: its(sides.zero) }, hasRivals, isOtherList) };
  });
  const better = new Set(questions.flatMap(({ key, figures }) => {
    const words = figures.filter(({ basis }) => basis === "searched").map(({ side }) => side);
    return words.includes("better") && !words.includes("worse") ? [key] : [];
  }));
  const pages = sides.now.flatMap((one) => [...new Set(citedBy(one).flatMap((url) => (isOwn(url, after.own) ? (pageOf(url) ?? []) : [])))].map((page) => ({ page, key: one.key })));
  const [restedThen, restsNow] = [restingOn(sides.then, before.own).by, restingOn(sides.now, after.own).by];
  const [[namedThen, namedNow], [modelsThen, modelsNow]] = await Promise.all([Promise.all([namedIn(siteId, base), namedIn(siteId, run)]), Promise.all([modelsOf(base), modelsOf(run)])]);
  return {
    state: "ok",
    pairs: { shared: shared.size, of: new Set([...before.answers, ...after.answers].map(({ pair }) => pair)).size },
    gone: [...before.read.difference(after.read)],
    figures: figuresOf(sides, hasRivals, isOtherList),
    levels: { found: levelOf("own_cited"), mentioned: levelOf("buying_presence"), recommended: levelOf("answers_recommended"), first: levelOf("answers_first") },
    questions,
    cited: [...Map.groupBy(pages, ({ page }) => page)].map(([page, of]) => ({ page, answers: of.length, better: [...new Set(of.map(({ key }) => key))].filter((key) => better.has(key)) })).sort((a, b) => b.answers - a.answers || a.page.localeCompare(b.page)),
    wrong: newWrong(before.answers, sides.now),
    domains: [...new Set([...restsNow.keys(), ...restedThen.keys()])].map((host) => ({ host, then: presenceIn(restedThen.get(host) ?? []), now: presenceIn(restsNow.get(host) ?? []) })).sort((a, b) => b.now.of - a.now.of || b.then.of - a.then.of || a.host.localeCompare(b.host)),
    mentions: [...new Set([...namedNow.keys(), ...namedThen.keys()])].map((name) => ({ name, then: namedThen.get(name) ?? null, now: namedNow.get(name) ?? null })),
    models: [...modelsNow].flatMap(([platform, now]) => { const then = modelsThen.get(platform); return then && then !== now ? [{ platform, then, now }] : []; }),
  };
}

/** Buying answers that recommend each firm of today's list and ours (`id` null), of those that searched and could be read. `since`: over the pairs that point zero and the newest measurement share; null when they cannot be compared, or the firm was not on the list at point zero. */
export type FirmsRecommended = {
  zero: { runId: string; at: Date };
  newest: { runId: string; at: Date };
  firms: { id: string | null; now: Fraction; since: { then: Fraction; now: Fraction } | null }[];
};
/** Null: there is no point zero, or the profile is not confirmed. */
export async function recommendedByFirm(siteId: string): Promise<FirmsRecommended | null> {
  const [runs, us] = await Promise.all([comparedRuns(siteId), usOf(siteId)]);
  if (!runs || !us) return null;
  const { zero, newest } = { zero: runs.zero, newest: runs.newest ?? runs.zero };
  const [then, now, usThen] = await Promise.all([measuredBy(siteId, zero.id, true), measuredBy(siteId, newest.id, true), usOf(siteId, zero.at)]);
  const shared = newest.id !== zero.id && now.version && then.version === now.version ? then.read.intersection(now.read) : new Set<string>();
  const countIn = (answers: One[], id: string | null): Fraction => {
    const parts = partsOf("answers_recommended", answers, "searched");
    return { hits: parts.filter(({ one }) => (id === null ? one.outcome.recommended : one.rivals.includes(id))).length, of: parts.length };
  };
  const within = ({ answers }: Measured) => answers.filter(({ pair }) => shared.has(pair));
  return {
    zero: { runId: zero.id, at: zero.at },
    newest: { runId: newest.id, at: newest.at },
    firms: [null, ...us.rivals.map(({ id }) => id)].map((id) => {
      const since = { then: countIn(within(then), id), now: countIn(within(now), id) };
      const isListed = id === null || !!usThen?.rivals.some((one) => one.id === id);
      return { id, now: countIn(now.answers, id), since: isListed && since.then.of && since.now.of ? since : null };
    }),
  };
}

/** Weeks between two measurements that say the same thing twice. Plans are made for an hour of a day, so some minutes may lack. */
const APART = 27.5 * 86_400_000;
export type RecommendedRun = { at: Date; firms: { id: string; hits: number }[]; others: { name: string; host: null; hits: number }[]; of: number };
/** The newest measurement and the last one at least four weeks before it that the same reader read: how many buying answers recommend each firm of today's list, and each other firm that the answers prove. Empty: there are no two such. */
export async function recommendedRuns(siteId: string): Promise<RecommendedRun[]> {
  const [runs, us] = await Promise.all([comparedRuns(siteId), usOf(siteId)]);
  if (!runs?.newest || !us) return [];
  const { newest } = runs;
  const before = [runs.previous, runs.zero].find((one) => one && newest.at.getTime() - one.at.getTime() >= APART);
  if (!before) return [];
  const measured = await Promise.all([newest, before].map(async ({ id, at }) => ({ at, ...(await measuredBy(siteId, id, true)) })));
  if (!measured[0].version || measured[0].version !== measured[1].version) return [];
  return measured.map(({ at, answers, rivals }) => {
    const parts = partsOf("answers_recommended", answers, "searched");
    const hitsOf = (id: string) => parts.filter(({ one }) => one.rivals.includes(id)).length;
    const isListed = (id: string) => us.rivals.some((one) => one.id === id);
    return { at, firms: us.rivals.map(({ id }) => ({ id, hits: hitsOf(id) })), others: rivals.flatMap(({ id, name }) => (isListed(id) ? [] : [{ name, host: null, hits: hitsOf(id) }])), of: parts.length };
  });
}
