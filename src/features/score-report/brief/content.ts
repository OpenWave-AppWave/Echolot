import { isQuestion, questionKey, serviceOf } from "@/lib/phrases";
import type { FactType } from "@/platform/db/fact-types";
import { demandOf, type Month, type PhraseOrigin, type QuestionSource, type Subject } from "@/platform/db/question-kinds";
import type { T } from "../ui/guide-text";
import type { BriefFact, OwnerQuestion } from "./data";
import { code } from "./markdown";
import { sourceOf } from "./stated";
import type { BriefText } from "./text";

// The plan of one answer to one question of customers, for whoever writes it. Code puts it together from stored records; no
// sentence of the answer is written here, and what no confirmed fact holds is a question to the owner.

/** What is stored about a question that the website does not answer. */
export type TopicKnown = {
  taskId: string;
  question: string; subject: Subject; source: QuestionSource; sourceText: string; service: string | null;
  /** The page that answers a part of it; null when none does or that is not known. */
  page: string | null;
  /** What the page lacks, in the words of the model or as one of its two codes. */
  missing: string | null;
  demand: number | null;
  vacant: { hits: number; of: number } | null;
  /** The assistants are asked it in a measurement. */
  isAsked: boolean;
  phrases: { text: string; months: Month[]; origin: PhraseOrigin }[];
};
export const USES = ["h1", "h2", "lead", "price_list", "title", "schema", "unused"] as const;
export type Use = (typeof USES)[number];

/** What an honest answer of each subject rests on: kinds of facts to state, and what to ask the owner when they are not there. */
const NEEDS: Record<Subject, { types: FactType[]; ask: OwnerQuestion["key"][] }> = {
  price: { types: ["price", "timeline", "service"], ask: ["prices", "terms"] },
  problems: { types: ["not_done", "differentiator", "timeline"], ask: ["refusals", "terms"] },
  comparisons: { types: ["price", "timeline", "differentiator", "not_done"], ask: ["difference", "prices"] },
  reviews: { types: ["client", "number", "education", "event"], ask: ["reviews", "clients"] },
  lists: { types: ["differentiator", "price", "client", "education", "address"], ask: ["difference", "area"] },
  other: { types: ["service", "price", "timeline", "differentiator", "not_done", "hours", "address"], ask: ["process"] },
};
/** The kind of fact that answers a question to the owner. The others have none in the register, so they are always asked. */
const ANSWERS: Partial<Record<OwnerQuestion["key"], FactType>> = { prices: "price", refusals: "not_done", difference: "differentiator", clients: "client" };
const MOST_FACTS = 20;
const MOST_PHRASES = 10;
const PRICE_WORDS = /(?<!\p{L})(?:cen[aęyo]|cennik|koszt|ile (?:to )?kosztuj|pric|costs?(?!\p{L})|how much|preis|kosten|was kostet)/iu;
const isSame = (one: string, other: string) => questionKey(one) !== "" && questionKey(one) === questionKey(other);
const isIn = (words: string, text: string) => serviceOf(text, [words]) !== null;

type Site = { services: string[]; city: string | null; language: string | null };
/** `new`: pages were read and none of them speaks of the service. `choose`: nobody knows which page it should be. */
export type Where = { kind: "better" | "section"; page: string } | { kind: "new"; service: string } | { kind: "choose" };

/** A section of a page that exists comes before a new page. */
function whereOf(page: string | null, service: string | null, register: BriefFact[]): Where {
  if (page) return { kind: "better", page };
  const read = register.filter(({ source }) => source === "site");
  if (!service || !read.length) return { kind: "choose" };
  const said = new Map<string, number>();
  for (const one of read) if (isSame(one.subject ?? "", service) || (one.type === "service" && isSame(one.value, service))) for (const address of one.addresses) said.set(address, (said.get(address) ?? 0) + 1);
  // The home page speaks of every service: it is the last choice, after the page that carries the name and the one that says most.
  const rank = (address: string) => (address === "/" ? -1 : isIn(service, address.replace(/[^\p{L}\p{N}]+/gu, " ")) ? 1 : 0);
  const [best] = [...said].sort(([a, x], [b, y]) => rank(b) - rank(a) || y - x || a.localeCompare(b));
  return best && best[0] !== "/" ? { kind: "section", page: best[0] } : { kind: "new", service };
}

/** Where each phrase may go. A proposal: code cannot hear whether a phrase sounds natural in a sentence. */
export function usesOf(phrases: TopicKnown["phrases"], { service, isNewPage, city, language }: { service: string | null; isNewPage: boolean; city: string | null; language: string | null }): { text: string; demand: number | null; use: Use }[] {
  const known = phrases.map(({ text, months, origin }) => ({ text, origin, demand: demandOf(months)?.median ?? null }))
    // What this app put together proves nothing until somebody has searched for it.
    .filter(({ origin, demand }) => origin !== "made" || demand)
    .sort((a, b) => (b.demand ?? -1) - (a.demand ?? -1) || a.text.localeCompare(b.text))
    .slice(0, MOST_PHRASES);
  const seen = new Set<string>();
  const taken = new Set<Use>(isNewPage && service && known.some(({ text, demand }) => demand !== 0 && isSame(text, service)) ? ["h1"] : []);
  const once = (use: Use) => !taken.has(use) && !!taken.add(use);
  const useOf = (text: string, demand: number | null): Use => {
    const key = questionKey(text);
    // Two forms of one phrase are one phrase.
    if (demand === 0 || seen.has(key)) return "unused";
    seen.add(key);
    if (isQuestion(text, language ?? "")) return "h2";
    if (PRICE_WORDS.test(text)) return "price_list";
    if (service && isSame(text, service)) return isNewPage ? "h1" : "schema";
    if (city && isIn(city, text)) return "title";
    return isNewPage && once("h1") ? "h1" : once("lead") ? "lead" : "title";
  };
  return known.map(({ text, demand }) => ({ text, demand, use: useOf(text, demand) }));
}

export type Content = ReturnType<typeof contentOf>;
/** `stated`: the confirmed facts that nothing contradicts. `register`: every fact that holds now, only to find the page of a service. */
export function contentOf(topic: TopicKnown, { stated, register, site }: { stated: BriefFact[]; register: BriefFact[]; site: Site }) {
  const { subject } = topic;
  const service = topic.service && site.services.includes(topic.service) ? topic.service : serviceOf(topic.question, site.services);
  const needs = NEEDS[subject];
  const isAbout = (one: BriefFact) => {
    if (!service) return true;
    if (one.type === "service") return isSame(one.value, service) || isSame(one.subject ?? "", service);
    if (one.type === "price" || one.type === "timeline") return isSame(one.subject ?? "", service);
    return !site.services.some((other) => other !== service && isSame(one.subject ?? "", other));
  };
  const facts = needs.types.flatMap((type) => stated.filter((one) => one.type === type && isAbout(one)));
  const where = whereOf(topic.page, service, register);
  return {
    topic, service, where,
    facts: facts.slice(0, MOST_FACTS),
    moreFacts: Math.max(0, facts.length - MOST_FACTS),
    ask: needs.ask.filter((key) => !ANSWERS[key] || !facts.some(({ type }) => type === ANSWERS[key])),
    // The model's words for what is not there may hold a figure that nobody has confirmed.
    lacks: topic.missing && !["no_fact", "buried"].includes(topic.missing) && !/\p{N}/u.test(topic.missing) ? topic.missing : null,
    phrases: usesOf(topic.phrases, { service, isNewPage: where.kind === "new", city: site.city, language: site.language }),
  };
}

export type Part = { key: string; title: string; help?: string; items: string[]; isNumbered?: boolean };
type Words = { t: T; format: { number(value: number): string }; text: BriefText; day: (date: Date) => string; /** How words that are not ours are set: in a code span where an agent reads them. */ mark?: (text: string) => string };

/** What holds for every brief alike. */
export const commonParts = ({ t, text: { content } }: Pick<Words, "t" | "text">, isNewPage: boolean): Part[] => [
  ...(isNewPage ? [{ key: "sections", title: t("tasks.brief.sections"), items: content.sections, isNumbered: true }] : []),
  { key: "rules", title: t("tasks.brief.rules"), items: content.rules, isNumbered: true },
  { key: "consents", title: t("tasks.brief.consents"), items: content.consents },
];

/** What is about this question alone. */
export function ownParts({ topic, service, where, facts, moreFacts, ask, lacks, phrases }: Content, { t, format, text, day, mark = code }: Words): Part[] {
  const { content } = text;
  const places = { better: () => content.where.better(mark(topic.page!)), section: () => content.where.section(mark((where as { page: string }).page)), new: () => content.where.fresh(mark(service!)), choose: () => content.where.choose };
  return [
    { key: "source", title: t("tasks.brief.source"), items: [
      t(`questions.sources.${topic.source}`, { text: mark(topic.sourceText) }),
      ...(topic.demand === null ? [] : [`${t("tasks.detail.demand")}: ${format.number(topic.demand)}`]),
      ...(topic.vacant ? [`${t("tasks.detail.vacant")}: ${t("tasks.vacant", topic.vacant)}`] : []),
    ] },
    { key: "topic", title: `${t("tasks.brief.topic")}: ${t(`questions.subjects.${topic.subject}`)}`, items: content.topics[topic.subject] },
    { key: "where", title: t("tasks.brief.where"), items: [places[where.kind]()] },
    { key: "facts", title: t("tasks.brief.facts"), ...(!facts.length && { help: t("tasks.brief.noFacts") }), items: [
      ...facts.map((one) => `${t(`register.types.${one.type}`)}${one.subject ? `, ${mark(one.subject)}` : ""}: ${mark(one.value)} (${sourceOf(one, { text, day }, mark).source})`),
      ...(moreFacts ? [content.moreFacts(moreFacts)] : []),
    ] },
    ...(ask.length || lacks ? [{ key: "missing", title: t("tasks.brief.missing"), help: t("tasks.brief.missingHelp"), items: [
      ...ask.map((key) => `${text.questions.owner[key]}${service ? ` (${mark(service)})` : ""}`),
      ...(lacks ? [content.lacks(mark(lacks))] : []),
    ] }] : []),
    ...(phrases.length ? [{ key: "phrases", title: t("tasks.brief.phrases"), help: content.phrasesHelp, items: phrases.map(({ text: phrase, demand, use }) => `${mark(phrase)}. ${t("tasks.brief.use")}: ${content.uses[use]}. ${demand === null ? content.noDemand : content.searches(format.number(demand))}`) }] : []),
    { key: "worked", title: t("tasks.brief.worked"), items: [content.worked.site, topic.isAsked ? content.worked.asked : content.worked.notAsked] },
  ];
}

export const linesOf = (parts: Part[], level: "##" | "####") => parts.flatMap(({ title, help, items, isNumbered }) => [`${level} ${title}`, "", ...(help ? [help, ""] : []), ...items.map((one, i) => `${isNumbered ? `${i + 1}.` : "-"} ${one}`), ...(items.length ? [""] : [])]);

/** One brief as a person copies it, whole by itself. */
export const contentMarkdown = (one: Content, words: Omit<Words, "mark">) =>
  [`# ${words.t("tasks.brief.title")}`, "", words.t("tasks.brief.help"), "", words.text.howToRead[1], "", `**${words.t("tasks.brief.question")}:** ${code(one.topic.question)}`, "", ...linesOf([...ownParts(one, words), ...commonParts(words, one.where.kind === "new")], "##")].join("\n");
