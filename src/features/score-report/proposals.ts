import type { AnswerNow, Report } from "@/features/answers/server";
import type { Check } from "@/features/site-audit/server";
import { isOwn, pageOf } from "@/lib/own-address";
import { compared, onePrice, priceIn } from "@/lib/terms";
import { loose, numbersIn, stands } from "@/lib/text";
import type { SourceType } from "@/platform/db/answer-kinds";
import type { finding, task, TaskReason, TopicState } from "@/platform/db/schema";
import { ARTICLE_CODE, BING_CODES, isOfGroup, isOfLinks, isOfRivals, type Matter, MATTERS, NO_TASK, REGISTER_CODES, REVIEW_CODES, type RivalCode, SYMPTOM_CODES, type SymptomCode, TOPIC_CODE } from "./matters";
import type { ToImprove } from "@/platform/db/articles";
import type { LinkReason } from "./links";
import type { RivalReason } from "./rivals";

// The one way into the queue. Three kinds of input become proposals: findings, what the answers show, and questions of
// customers that no page answers. Proposals about one matter in one place are one task with all its reasons.

/** What a task is made of, without its life: who decided what, and when. */
export type Proposal = Required<Pick<typeof task.$inferInsert, "matter" | "place" | "pageId" | "topicId" | "stage" | "strength" | "impact" | "effort" | "owner" | "area" | "phase" | "isGuess" | "reasons">>;
export type Site = { host: string; services: string[]; /** Pages of the site by their address. */ pageIds: ReadonlyMap<string, string>; /** When the run began: what was only guessed has no other date. */ at: Date };
export type Finding = Pick<typeof finding.$inferSelect, "code" | "stage" | "strength" | "receiver" | "details" | "evidence" | "tool" | "measuredAt" | "rawResponseId" | "confirmedBy">;
type Strength = Finding["strength"];
/** One reason with the place it speaks of. `service`: null when nobody can tell which one. */
type Piece = { line: Matter; stage: number | null; strength: Strength; topicId: string | null; service: string | null; pages: string[]; amounts: string[]; reason: TaskReason };

/** The versions of one fact, as the register of facts stores them. */
const sidesOf = ({ sides }: Record<string, unknown>) => (Array.isArray(sides) ? sides : []) as { value: string; address: string | null }[];
const textsIn = (value: unknown) => (Array.isArray(value) ? value.filter((one) => typeof one === "string") : []);

/** One form of an address of the site: its path. An address elsewhere stays whole. */
export function placeOf(address: string, host: string): string {
  if (!/^https?:/i.test(address)) return address;
  const page = pageOf(address);
  if (!page || (page !== host && !page.startsWith(`${host}/`) && !page.startsWith(`${host}?`))) return address;
  const path = page.slice(host.length);
  return path.startsWith("/") ? path : `/${path}`;
}
/** The service of the site that a name or a sentence is about; the longest one that fits. */
export function serviceOf(said: string | null, services: string[]): string | null {
  if (!said) return null;
  const longest = services.filter(Boolean).toSorted((a, b) => b.length - a.length);
  return longest.find((one) => loose(one) === loose(said)) ?? longest.find((one) => stands(one, said)) ?? null;
}
/** The page a Markdown version belongs to. */
const pageBehind = (address: string) => address.replace(/(?:\/index)?\.md$/i, "") || "/";

function reasonOf(finding: Finding, details: Record<string, unknown>, { at }: Site): TaskReason {
  const { code, stage, evidence, tool, measuredAt, rawResponseId, confirmedBy } = finding;
  return { code, stage, details: { ...details, ...(confirmedBy && { settledBy: confirmedBy }) }, evidence, tool, measuredAt: (measuredAt ?? at).toISOString(), rawResponseId };
}

/** Findings as pieces: one for each page, and one for each price that differs. */
function piecesOf(found: Finding, site: Site): Piece[] {
  if (found.receiver !== "task" || (NO_TASK as readonly string[]).includes(found.code)) return [];
  const line = MATTERS[found.code];
  if (!line) throw new Error(`no matter for the finding ${found.code}`);
  const { details } = found;
  const place = (address: string) => placeOf(address, site.host);
  const routes = [...new Set(textsIn(details.routes).map(place))];
  const piece = (more: Partial<Piece>, said: Record<string, unknown> = details): Piece => ({ line, stage: found.stage, strength: found.strength, topicId: null, service: null, pages: [], amounts: [], ...more, reason: reasonOf(found, said, site) });
  if (line.scope === "page") {
    // A line that names another page belongs to that one.
    const own = (address: string, value: unknown) => (Array.isArray(value) ? value.filter((one) => typeof one !== "string" || !textsIn(details.routes).some((other) => place(other) !== address && one.startsWith(`${other}: `))) : value);
    return routes.length ? routes.map((address) => piece({ pages: [address] }, { ...Object.fromEntries(Object.entries(details).map(([key, value]) => [key, own(address, value)])), routes: [address] })) : [piece({})];
  }
  if (line.scope !== "service") return [piece({ pages: routes })];

  if ((REGISTER_CODES as readonly string[]).includes(found.code)) {
    const sides = sidesOf(details);
    const pages = [...new Set(sides.flatMap(({ address }) => (address ? place(address) : [])))];
    const amounts = found.code.includes("price") ? sides.flatMap(({ value }) => numbersIn(value)) : [];
    return [piece({ service: serviceOf(details.subject as string | null, site.services), pages, amounts }, { ...details, routes: pages })];
  }
  const [lines, services, types, at, sentences] = ["prices", "services", "types", "at", "sentences"].map((key) => textsIn(details[key]));
  const said = lines.length ? lines : textsIn(details.wrong);
  if (!said.length) return [piece({ pages: routes })];
  return said.map((text, i): Piece => {
    const isPrice = !types.length || types[i] === "price";
    const page = at[i] ? place(at[i]) : (routes[0] ?? null);
    const service = serviceOf(services[i] || (found.code === "price_in_file" ? sentences[i] : null) || null, site.services);
    // "/oferta: Naprawa 2 h: 200 PLN / 250 zł": only what follows the page and the name are amounts.
    const start = lines.length ? [at[i], services[i]].filter(Boolean).map((one) => `${one}: `).join("") : "";
    const pages = page ? [found.code === "price_in_file" ? pageBehind(page) : page] : [];
    return { ...piece({ service, pages, amounts: isPrice ? numbersIn(text.startsWith(start) ? text.slice(start.length) : text) : [] }, { [lines.length ? "prices" : "wrong"]: [text], ...(services[i] && { services: [services[i]] }), ...(types[i] && { types: [types[i]] }), routes: page ? [page] : [] }), ...(!isPrice && { line: { ...line, matter: "facts_agree" } }) };
  });
}

const meet = (some: string[], others: string[]) => some.some((one) => others.includes(one));
const samePair = (some: string[], others: string[]) => some.length > 0 && new Set(some).symmetricDifference(new Set(others)).size === 0;

/** Where each piece belongs. A price without a service joins the task with the same two amounts, or on the same page. */
function placed(pieces: Piece[]): Map<string, Piece[]> {
  const groups = new Map<string, Piece[]>();
  const put = (piece: Piece, place: string) => void (groups.get(`${piece.line.matter} ${place}`)?.push(piece) ?? groups.set(`${piece.line.matter} ${place}`, [piece]));
  const isWhole = (matter: string) => pieces.some(({ line }) => line.matter === matter && line.scope === "site");
  const loosePieces: Piece[] = [];
  for (const piece of pieces) {
    const { line, topicId, service, pages } = piece;
    if (line.scope === "topic") put(piece, topicId!);
    // A reason about the whole website takes in those about its pages.
    else if (line.scope === "site" || isWhole(line.matter)) put(piece, "");
    else if (line.scope === "page") put(piece, pages[0] ?? "");
    else if (service) put(piece, service);
    else loosePieces.push(piece);
  }
  for (const piece of loosePieces) {
    const same = [...groups.values()].filter(([{ line }]) => line.matter === piece.line.matter);
    const group = same.find((of) => of.some(({ amounts }) => samePair(amounts, piece.amounts))) ?? same.find((of) => of.some(({ pages }) => meet(pages, piece.pages)));
    if (group) group.push(piece);
    else put(piece, piece.pages[0] ?? "");
  }
  return groups;
}

const STRENGTHS: Strength[] = ["strong", "medium", "cheap"];
/** Proposals of one run, each matter once in each place. */
export function proposalsOf({ findings, symptoms, topics, rivals = [], links = [], articles = [] }: { findings: Finding[]; symptoms: Symptom[]; topics: UnansweredTopic[]; rivals?: RivalReason[]; links?: LinkReason[]; articles?: ToImprove[] }, site: Site): Proposal[] {
  const pieces = [...findings.flatMap((one) => piecesOf(one, site)), ...symptoms.flatMap((one) => (one.state === "present" ? [pieceOfSymptom(one, site)] : [])), ...topics.flatMap((one) => (one.state === "no" || one.state === "partly" ? [pieceOfTopic(one, site)] : [])), ...piecesOfRivals(rivals, symptoms.some(({ code, state }) => code === "absent_prices" && state === "present")), ...links.map(pieceOfLink), ...articles.map((one) => pieceOfArticle(one, site))];
  return [...placed(pieces)].map(([key, of]): Proposal => {
    const isGuess = of.every(({ reason }) => reason.evidence === "hypothesis");
    // The reason that weighs most says how the work is done; one that was measured comes before a guess.
    const [lead] = of.toSorted((a, b) => Number(a.reason.evidence === "hypothesis") - Number(b.reason.evidence === "hypothesis") || b.line.impact - a.line.impact || a.reason.code.localeCompare(b.reason.code));
    const { matter, impact, effort, owner, area, phase } = lead.line;
    const place = key.slice(matter.length + 1);
    const stages = of.flatMap(({ stage }) => stage ?? []);
    return {
      matter, place, impact, effort, owner, area, phase, isGuess,
      pageId: site.pageIds.get(place) ?? null, topicId: lead.topicId,
      // Always from the top of the funnel.
      stage: stages.length ? Math.min(...stages) : null,
      strength: STRENGTHS.find((strength) => of.some((one) => one.strength === strength))!,
      reasons: of.map(({ reason }) => reason),
    };
  });
}

// What the answers show

/** `hits` of `of` answers. `unknown`: not every answer was read, there are too few of them, or one question or one platform alone shows it. */
export type Symptom = { code: SymptomCode; stage: number | null; state: "present" | "absent" | "unknown"; hits: number; of: number; details: Record<string, unknown>; at: Date | null };
/** Fewer answers than this show no habit of the assistants. */
const FEWEST = 3;
/** So many different questions, and platforms, have to show a sign: an answer that is asked for again repeats itself. */
const SPREAD = 2;
/** The kind of source behind at least one in so many answers without the firm is where the answers come from. */
const ONE_IN = 4;
const SYMPTOMS: Record<SymptomCode, { stage: number | null; strength: Strength }> = {
  facts_old: { stage: 1, strength: "strong" }, facts_invented: { stage: null, strength: "medium" },
  absent_listings: { stage: 2, strength: "strong" }, absent_prices: { stage: 2, strength: "strong" }, absent_rankings: { stage: 2, strength: "strong" },
  only_home_cited: { stage: 4, strength: "medium" }, bots_absent: { stage: 3, strength: "strong" }, firm_confused: { stage: 2, strength: "medium" },
};
const RESTS_ON = { absent_listings: ["listing"], absent_prices: ["price_page"], absent_rankings: ["ranking", "directory"] } as const satisfies Partial<Record<SymptomCode, SourceType[]>>;

/**
 * The eight signs of the method's table of reactions, each with its count. Only answers with a web search: those from
 * memory do not follow a change of the website. `types`: what kind of website each source is, null when somebody looked
 * and could not tell. `botsKeptOut`: whether the
 * stage about bots saw one refused; null when nobody knows.
 */
export function symptomsOf({ us, answers }: Pick<Report, "us" | "answers">, types: ReadonlyMap<string, SourceType | null>, botsKeptOut: boolean | null): Symptom[] {
  const asked = answers.filter(({ basis }) => basis !== "memory");
  const isAllRead = asked.length > 0 && asked.every(({ outcome }) => outcome.standing !== "unread");
  const plain = asked.filter(({ outcome }) => !["unread", "refused", "uncertain"].includes(outcome.standing));
  const at = asked.reduce<Date | null>((last, { answeredAt }) => (last && last > answeredAt ? last : answeredAt), null);
  /** `fewest`: fewer answers than this say nothing either way. `isOpen`: something was not read that could still show it. */
  const say = (code: SymptomCode, among: AnswerNow[], shows: (one: AnswerNow) => boolean, isPresent: (hits: number, of: number) => boolean, { fewest = 1, isOpen = false, more = () => ({}) }: { fewest?: number; isOpen?: boolean; more?: (hits: AnswerNow[]) => Record<string, unknown> } = {}): Symptom => {
    const hits = among.filter(shows);
    const [isEnough, isSeen] = [among.length >= fewest, isPresent(hits.length, among.length)];
    const isSpread = (of: AnswerNow[]) => [of.map(({ questionId }) => questionId), of.map(({ platform }) => platform)].every((all) => new Set(all).size >= SPREAD);
    const present = isEnough && isSeen && isSpread(hits);
    // One question or one platform says as little about a sign that is gone as about one that is there.
    return { code, stage: SYMPTOMS[code].stage, state: present ? "present" : isEnough && !isSeen && isSpread(among) && isAllRead && !isOpen ? "absent" : "unknown", hits: hits.length, of: among.length, at, details: present ? { answers: hits.slice(0, 5).map(({ id }) => id), platforms: [...new Set(hits.map(({ platform }) => platform))], ...more(hits) } : {} };
  };
  const some = (hits: number) => hits > 0;

  const ours = plain.filter(({ outcome }) => outcome.standing === "ours");
  const wrongIn = (verdict: "stale" | "invented") => ({ statements }: AnswerNow) => statements.filter((one) => one.verdict === verdict && (!one.priceOf || one.priceOf === "firm"));
  const facts = (code: SymptomCode, verdict: "stale" | "invented") => say(code, ours.filter(({ statements }) => statements.some((one) => one.verdict)), (one) => wrongIn(verdict)(one).length > 0, some, { more: (hits) => ({ wrong: [...new Set(hits.flatMap(wrongIn(verdict)).map(({ value, known }) => (known ? `${value} / ${known.value}` : value)))].slice(0, 20) }) });

  const buying = plain.filter(({ basket }) => basket === "buying");
  const without = buying.filter(({ outcome }) => outcome.standing !== "ours");
  // The firm is absent when at least half of the answers go without it. Otherwise all of them show that it is not.
  const isAbsent = without.length * 2 >= buying.length;
  const isUntyped = isAbsent && without.some(({ sources }) => sources.some(({ cited, host, url }) => cited && !types.has(host) && !isOwn(url, us.own)));
  const restsOn = (code: keyof typeof RESTS_ON) => {
    const from = ({ sources }: AnswerNow) => sources.filter(({ cited, host }) => cited && (RESTS_ON[code] as readonly SourceType[]).includes(types.get(host)!)).map(({ host }) => host);
    return say(code, isAbsent ? without : buying, (one) => one.outcome.standing !== "ours" && from(one).length > 0, (hits, of) => isAbsent && hits >= FEWEST && hits * ONE_IN >= of, { fewest: FEWEST, isOpen: isUntyped, more: (hits) => ({ hosts: [...new Set(hits.flatMap(from))].slice(0, 20) }) });
  };

  const homes = new Set(us.own.map(({ host, basePath }) => `${host}${basePath}`));
  const ownIn = ({ sources }: AnswerNow) => sources.filter(({ cited, url }) => cited && isOwn(url, us.own));
  const citing = asked.filter((one) => ownIn(one).length > 0);
  const isHomeOnly = (one: AnswerNow) => ownIn(one).every(({ url }) => homes.has(pageOf(url) ?? ""));
  const read = asked.filter(({ outcome }) => outcome.standing !== "refused");
  return [
    facts("facts_old", "stale"),
    facts("facts_invented", "invented"),
    restsOn("absent_listings"), restsOn("absent_prices"), restsOn("absent_rankings"),
    say("only_home_cited", citing, isHomeOnly, (hits, of) => hits === of, { fewest: FEWEST }),
    // That no answer uses the website proves nothing about bots by itself; next to a bot that was refused it does.
    say("bots_absent", read, ({ outcome }) => !outcome.cited && !outcome.found, (hits, of) => botsKeptOut === true && hits === of, { fewest: FEWEST, isOpen: botsKeptOut === null }),
    say("firm_confused", plain.filter(({ outcome }) => outcome.standing !== "absent"), ({ outcome, statements }) => outcome.standing === "collision" || statements.some(({ verdict }) => verdict === "collision"), some),
  ];
}
function pieceOfSymptom({ code, stage, hits, of, details, at }: Symptom, site: Site): Piece {
  return { line: MATTERS[code], stage, strength: SYMPTOMS[code].strength, topicId: null, service: null, pages: [], amounts: [], reason: { code, stage, details: { ...details, hits, of }, evidence: "confirmed", tool: "answers", measuredAt: (at ?? site.at).toISOString(), rawResponseId: null } };
}

/** A question of the bank with how the pages answer it. `vacant`: answers to it that recommend nobody; null when it was not asked. */
export type UnansweredTopic = { id: string; question: string; state: TopicState | null; missing: string | null; /** Searches a month, the median of a year. */ demand: number | null; vacant: { hits: number; of: number } | null; /** When the pages were held against it. */ at: Date | null };
function pieceOfTopic({ id, question, state, missing, demand, vacant, at }: UnansweredTopic, site: Site): Piece {
  return { line: MATTERS[TOPIC_CODE], stage: 5, strength: "medium", topicId: id, service: null, pages: [], amounts: [], reason: { code: TOPIC_CODE, stage: 5, details: { question, state, missing, demand, vacant }, evidence: "confirmed", tool: "read_website", measuredAt: (at ?? site.at).toISOString(), rawResponseId: null } };
}

const RIVALS: Record<RivalCode, { stage: number; strength: Strength }> = { rival_text: { stage: 5, strength: "medium" }, rival_price: { stage: 5, strength: "medium" }, rival_term: { stage: 5, strength: "cheap" }, rivals_reviews_faster: { stage: 2, strength: "medium" } };
/** One reason of a kind for each task. Prices and terms join the task for the page with prices where there is one. */
function piecesOfRivals(rivals: RivalReason[], hasPricePage: boolean): Piece[] {
  const isPriced = ({ code }: RivalReason) => hasPricePage && (code === "rival_price" || code === "rival_term");
  return [...Map.groupBy(rivals, (one) => `${one.code} ${isPriced(one) ? "" : one.topicId}`).values()].map((of) => {
    const [first] = of;
    const { code } = first;
    const firmIds = [...new Set(of.flatMap((one) => one.firmIds))];
    const details = { topicIds: of.flatMap(({ topicId }) => topicId ?? []), questions: of.flatMap(({ question }) => question ?? []), firmIds, firms: firmIds.length || first.firms };
    const at = new Date(Math.max(...of.map((one) => one.at.getTime())));
    return { line: isPriced(first) ? MATTERS.absent_prices : MATTERS[code], ...RIVALS[code], topicId: isPriced(first) ? null : first.topicId, service: null, pages: [], amounts: [], reason: { code, stage: RIVALS[code].stage, details, evidence: "confirmed", tool: "rival_changes", measuredAt: at.toISOString(), rawResponseId: null } };
  });
}

const pieceOfArticle = ({ url, why, at }: ToImprove, { host }: Site): Piece => {
  const place = placeOf(url, host);
  return { line: MATTERS[ARTICLE_CODE], stage: null, strength: "medium", topicId: null, service: null, pages: [place], amounts: [], reason: { code: ARTICLE_CODE, stage: null, details: { why, routes: [place] }, evidence: "confirmed", tool: "articles", measuredAt: at.toISOString(), rawResponseId: null } };
};

/** An address of ours that others link to is the work on that address, whatever else was found there. */
const pieceOfLink = ({ code, to, count, at }: LinkReason): Piece => ({
  line: MATTERS[code], stage: null, strength: "cheap", topicId: null, service: null, pages: to ? [to] : [], amounts: [],
  reason: { code, stage: null, details: { count, ...(to && { routes: [to] }) }, evidence: "confirmed", tool: "link_check", measuredAt: at.toISOString(), rawResponseId: null },
});

// The life of a task between runs

export type StoredTask = Pick<typeof task.$inferSelect, "id" | "matter" | "place" | "state" | "doneAt" | "reasons">;
const pagesIn = (reasons: TaskReason[]) => reasons.flatMap(({ details }) => textsIn(details.routes).map(pageBehind));
const amountsIn = (reasons: TaskReason[]) => reasons.map(({ details }) => [...textsIn(details.prices), ...textsIn(details.wrong), ...sidesOf(details).map(({ value }) => value)].flatMap((line) => numbersIn(line.slice(line.lastIndexOf(": ") + 1))));

/**
 * The stored task of each proposal. A price whose service became known is still the same task: it is found by its page or
 * its amounts, and `place` is what its row should say from now on.
 */
export function matched(stored: StoredTask[], proposals: Proposal[], services: string[]): { proposal: Proposal; stored: StoredTask | null; place: string }[] {
  const exact = new Map(proposals.map((one) => [one, stored.find(({ matter, place }) => matter === one.matter && place === one.place) ?? null]));
  const taken = new Set([...exact.values()].flatMap((one) => one?.id ?? []));
  const isNamed = (place: string) => services.includes(place);
  return proposals.map((proposal) => {
    const same = exact.get(proposal)!;
    if (same || !["price_truth", "facts_agree"].includes(proposal.matter)) return { proposal, stored: same, place: proposal.place };
    // Two tasks with a service each are about two services.
    const free = stored.filter(({ id, matter, place }) => matter === proposal.matter && !taken.has(id) && isNamed(place) !== isNamed(proposal.place));
    const pairs = amountsIn(proposal.reasons);
    const found = free.find(({ reasons }) => amountsIn(reasons).some((one) => pairs.some((other) => samePair(one, other)))) ?? free.find(({ reasons }) => meet(pagesIn(reasons), pagesIn(proposal.reasons))) ?? null;
    if (found) taken.add(found.id);
    return { proposal, stored: found, place: found && isNamed(found.place) ? found.place : proposal.place };
  });
}

/** What the newest run knows of the checks behind the tasks. */
export type Now = {
  checks: (Pick<Check<string>, "code" | "state"> & Partial<Pick<Check<string>, "details">>)[];
  topics: ReadonlyMap<string, TopicState | null>; symptoms: Symptom[]; /** Whether the register of facts was built. */ isRegisterRead: boolean; /** Whether the reviews of the listing were ever read. */ areReviewsRead: boolean; /** The pages Bing was asked about, each with what is wrong with it there. */ bing: ReadonlyMap<string, (typeof BING_CODES)[number] | null>; proposals: Proposal[];
  /** The questions that are set aside, and the answers to them: no task rests on either. */
  aside: { topics: ReadonlySet<string>; answers: ReadonlySet<string> };
  /** The first count of a result that older rules read: see READING_VERSION. */
  isCorrection: boolean;
};
/** Whether the reason was looked at again and is gone. What nobody looked at stays. */
function isSettled({ code }: TaskReason, place: string, now: Now): boolean {
  // A page that answers the question by now ends the work on it, whoever asked for it.
  if (code === TOPIC_CODE || code === "phrase_group_article" || code === "phrase_group_offer") return now.topics.get(place) === "yes";
  // Each scoring proposes them again for as long as they hold.
  if (isOfRivals(code) || isOfLinks(code) || code === ARTICLE_CODE) return true;
  if ((SYMPTOM_CODES as readonly string[]).includes(code)) return now.symptoms.find((one) => one.code === code)?.state === "absent";
  if ((REGISTER_CODES as readonly string[]).includes(code)) return now.isRegisterRead;
  if ((REVIEW_CODES as readonly string[]).includes(code)) return now.areReviewsRead;
  if ((BING_CODES as readonly string[]).includes(code)) return now.bing.has(place) && now.bing.get(place) !== code;
  // A check speaks of every page at once and does not say which of them it could judge, so one page alone is never settled.
  const state = now.checks.find((one) => one.code === code)?.state;
  return state === "good" || state === "note";
}
/** Why a reading was wrong; kept with the decision that withdraws a task, and said in words beside it. */
export type Cause = "aside" | "contradicted" | "incomplete" | "price";
/** The findings whose verdict turns on how a price is written, which the recount reads again from the stored pages. */
const PRICE_CODES = ["price_in_data", "price_only_in_data", "price_in_file"];
const REGISTER_PRICE_CODES = ["price_differs", "price_to_check", "data_price_differs"];
/** "what was said / what the register says", where both are one price. */
const isOnePrice = (line: string) => {
  const [said, held] = line.split(" / ");
  return held !== undefined && onePrice(said, held);
};
/** Whether the versions the register held against each other are one price as it is read today. */
function wasOnePrice(code: string, details: Record<string, unknown>) {
  const [first, ...rest] = sidesOf(details).map(({ value }) => priceIn(value));
  // The data of a page holds one figure of a price that may be a range.
  return !!first && rest.length > 0 && rest.every((one) => !!one && (code === "data_price_differs" ? first.amounts.includes(one.amounts[0]) : compared(first, one) === "same"));
}
/**
 * Why a reason that nothing proposes any more rested on a wrong reading, or null: its question is not one of a customer,
 * another store shows the opposite, or, on the count that corrects older results, its reading was not whole or its price
 * was one.
 */
function misreadOf({ code, details }: TaskReason, place: string, now: Now): Cause | null {
  if (code === TOPIC_CODE) return now.aside.topics.has(place) ? "aside" : null;
  if (isOfGroup(code)) return now.aside.topics.has(`${details.topicId}`) ? "aside" : null;
  if (isOfRivals(code)) return textsIn(details.topicIds).length > 0 && textsIn(details.topicIds).every((id) => now.aside.topics.has(id)) ? "aside" : null;
  const wrong = textsIn(details.wrong);
  const isWrongPrice = wrong.length > 0 && wrong.every(isOnePrice);
  if ((SYMPTOM_CODES as readonly string[]).includes(code)) {
    // Only the first of its answers are kept with the reason: while another answer still shows it, nothing was wrong.
    const answers = textsIn(details.answers);
    if (answers.length && answers.every((id) => now.aside.answers.has(id)) && !now.symptoms.find((one) => one.code === code)?.hits) return "aside";
    return now.isCorrection && code === "facts_old" && isWrongPrice ? "price" : null;
  }
  if (REGISTER_PRICE_CODES.includes(code)) return now.isCorrection && wasOnePrice(code, details) ? "price" : null;
  const check = now.checks.find((one) => one.code === code);
  if (!check) return null;
  const isSaid = check.state === "wrong" || check.state === "maybe";
  // Only signs of the days of the run say that its reading was wrong: see contradiction.ts.
  if (!isSaid && check.details?.contradicted && check.details.misread) return "contradicted";
  if (!now.isCorrection) return null;
  const isPrice =
    PRICE_CODES.includes(code) ||
    (code === "page_elements" && textsIn(details.elements).join() === "price") ||
    // The same check speaks of other facts too, and a member can correct what an answer was said to hold.
    (code === "answer_from_page" && textsIn(details.types).every((type) => type === "price") && isWrongPrice);
  if (isPrice) return "price";
  return !isSaid && check.details?.misread ? "incomplete" : null;
}
/** The cause to give with a task that is withdrawn. */
export const causeOf = ({ reasons, place }: StoredTask, now: Now) => reasons.map((reason) => misreadOf(reason, place, now)).find((cause) => !!cause) ?? null;
/**
 * What the newest run makes of a stored task. `seen`: take its new reasons. `reopened`: it was done, and was measured again
 * since. `gone`: it leaves the queue. `withdrawn`: it leaves because it rested on a wrong reading. `kept`: nothing changes,
 * also its date. What a person closed stays closed.
 */
export function fateOf(stored: StoredTask, proposal: Proposal | null, now: Now): "seen" | "reopened" | "gone" | "withdrawn" | "kept" {
  const { matter, place, state, doneAt, reasons } = stored;
  if (state === "dismissed") return "kept";
  if (state === "done") return proposal && doneAt && proposal.reasons.some(({ measuredAt }) => new Date(measuredAt) > doneAt) ? "reopened" : "kept";
  if (proposal) return "seen";
  if (place !== "" && now.proposals.some((one) => one.matter === matter && one.place === "")) return "gone";
  if (!reasons.every((reason) => misreadOf(reason, place, now) || isSettled(reason, place, now))) return "kept";
  return causeOf(stored, now) ? "withdrawn" : "gone";
}
