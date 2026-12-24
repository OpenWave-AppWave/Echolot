import { detailsIn } from "@/features/site-audit";
import { loose } from "@/lib/text";
import { horizonsOf, HORIZONS } from "../horizons";
import { TOPIC_CODE, REGISTER_CODES } from "../matters";
import type { TaskRow } from "../read";
import { gapText } from "../ui/gap-text";
import { codeName, type Format, guideOf, type T } from "../ui/guide-text";
import type { BriefData, BriefFact } from "./data";
import { code, table } from "./markdown";
import type { BriefText, Instruction, PhaseKey } from "./text";
import { PHASES } from "./text";
import { en } from "./text.en";
import { pl } from "./text.pl";

// The agent brief: everything whoever works on the website needs, without the app. Code puts it together from stored records.

export type Words = { t: T; format: Format; locale: string };
export const BRIEF_SECTIONS = ["header", "facts", "questions", "queue", "access", "competitors", "phases", "antiPatterns", "notChecked"] as const;
export type BriefSection = (typeof BRIEF_SECTIONS)[number];

type Context = Words & { data: BriefData; text: BriefText; day: (date: Date) => string; facts: ReturnType<typeof sorted> };

/** Kinds of facts of which a firm has one true version for one thing. */
const SINGLE: BriefFact["type"][] = ["name", "address", "phone", "email", "hours", "price", "timeline"];
const CONFLICTS: Record<string, BriefFact["type"]> = { price_differs: "price", price_to_check: "price", data_price_differs: "price", time_differs: "timeline", hours_differ: "hours", name_differs: "name", phone_differs: "phone", data_phone_differs: "phone" };
const about = ({ type, subject }: BriefFact) => `${type} ${loose(subject ?? "")}`;

/** Only a confirmed fact that nothing contradicts may be stated. All the others are questions to the owner. */
function sorted({ facts, findings }: BriefData["register"]) {
  const versions = Map.groupBy(facts, about);
  const disagreements = findings.map(({ code: found, details }) => {
    const { subject, sides } = details as { subject?: string | null; sides?: { factId?: string | null; value: string; address: string | null }[] };
    return { code: found, subject: subject ?? null, sides: sides ?? [] };
  });
  const isDisputed = (fact: BriefFact) =>
    disagreements.some(({ code: found, subject, sides }) => sides.some(({ factId }) => factId === fact.id) || (CONFLICTS[found] === fact.type && (!subject || loose(subject) === loose(fact.subject ?? "")) && sides.some(({ value }) => loose(value) === loose(fact.value))))
    || (SINGLE.includes(fact.type) && new Set(versions.get(about(fact))!.map(({ value }) => loose(value))).size > 1);
  const disputed = facts.filter(isDisputed);
  return { stated: facts.filter((fact) => fact.confirmedAt && !disputed.includes(fact)), unconfirmed: facts.filter((fact) => !fact.confirmedAt && !disputed.includes(fact)), disputed, disagreements };
}

function sourceOf(fact: BriefFact, { text, day }: Context): { source: string; date: string } {
  if (fact.source === "site") {
    const date = day(fact.confirmedAt ?? fact.since);
    return { source: fact.confirmedAt ? text.facts.website(code(fact.addresses.join(", ")), date) : code(fact.addresses.join(", ")), date };
  }
  const date = fact.sourceDate ?? day(fact.since);
  return { source: text.facts[fact.source](code(fact.reference ?? ""), date), date };
}

const instructionOf = ({ site }: BriefData): Instruction => (site.platform === "nextjs" || site.platform === "wordpress" ? site.platform : "neutral");

function header({ data, text, day }: Context) {
  const { site, zero, today } = data;
  return [
    `# ${text.title}`, "", `${site.brand ? `${code(site.brand)}, ` : ""}${code(site.address)}`, "",
    text.dates({ zero: day(zero.at), today: day(today) }), ...(zero.status === "partial" ? ["", text.partial] : []), "",
    ...text.howToRead.map((one) => `- ${one}`), `- ${text.platform[instructionOf(data)]}`,
  ];
}

function facts(context: Context) {
  const { text, t, day, data, facts: { stated } } = context;
  return [
    `## 1. ${text.heading.facts}`, "",
    ...(!stated.length ? [text.facts.none] : [text.facts.help(day(data.today)), "", ...table(text.facts.columns, stated.map((fact) => {
      const { source, date } = sourceOf(fact, context);
      return [t(`register.types.${fact.type}`), fact.subject ? code(fact.subject) : "–", code(fact.value), source, date];
    }))]),
  ];
}

/** A task as the brief and the app say it, without the numbers of competitors. */
const ownOnly = (task: TaskRow): TaskRow => ({ ...task, reasons: task.reasons.map((one) => (one.code === "reviews_below_median" ? { ...one, details: {} } : one)) });
function guides({ data, t, format, facts: { stated } }: Context) {
  const { site, tasks, scored } = data;
  if (!scored) return null;
  const plan = horizonsOf(tasks.map(ownOnly), scored);
  const words = { t, format, timeZone: site.timeZone, language: site.language };
  return HORIZONS.map((horizon) => ({ horizon, tasks: plan[horizon].map(({ task, waits }) => ({ task, waits, guide: guideOf({ task, site: { host: site.host, basePath: site.basePath, platform: site.platform, language: site.language, timeZone: site.timeZone }, facts: stated }, words) })) }));
}

function questions(context: Context) {
  const { text, t, facts: { disputed, unconfirmed, disagreements }, data: { register } } = context;
  const nameOf = (fact: Pick<BriefFact, "type" | "subject">) => `${t(`register.types.${fact.type}`)}${fact.subject ? `: ${code(fact.subject)}` : ""}`;
  const said = (fact: BriefFact) => {
    const { source, date } = sourceOf(fact, context);
    return `${code(fact.value)} (${fact.source === "site" ? `${source}, ${date}` : source}${fact.confirmedAt ? `; ${text.questions.confirmedByOwner}` : ""})`;
  };
  const groups = [...Map.groupBy(disputed, about).values()].map((same) => [`- ${text.questions.differs(nameOf(same[0]))}`, ...same.map((fact) => `  - ${said(fact)}`)]);
  // Two versions that no fact of the register carries, such as a figure of the structured data alone.
  const apart = disagreements.filter(({ sides }) => !sides.some(({ value }) => disputed.some((fact) => loose(fact.value) === loose(value))))
    .map(({ code: found, subject, sides }) => [`- ${text.questions.differs(t(`register.codes.${found}`, { subject: subject ? code(subject) : "–" }))}`, ...sides.map(({ value, address }) => `  - ${code(value)}${address ? ` (${code(address)})` : ""}`)]);
  const missing = register.questions.filter(({ state }) => state !== "answered");
  const fromTasks = (guides(context) ?? []).flatMap(({ tasks: of }) => of).flatMap(({ guide, task }) => (guide.ask && task.state !== "done" ? [`- ${guide.ask.question} (${code(guide.place)})`] : []));
  const parts: [string, string[]][] = [
    [text.questions.disagree, [...groups, ...apart].flat()],
    [text.questions.unconfirmed, unconfirmed.map((fact) => `- ${nameOf(fact)}. ${text.questions.isItRight(code(fact.value), `${sourceOf(fact, context).source}, ${sourceOf(fact, context).date}`)}`)],
    [text.questions.missing, missing.map(({ key }) => `- ${text.questions.owner[key]}`)],
    [text.questions.tasks, [...new Set(fromTasks)]],
  ];
  const full = parts.filter(([, rows]) => rows.length);
  return [`## 2. ${text.heading.questions}`, "", ...(full.length ? full.flatMap(([title, rows]) => [`### ${title}`, "", ...rows, ""]) : [text.questions.none])];
}

function queue(context: Context) {
  const { text, t, day, data } = context;
  const all = guides(context);
  if (!all) return [`## 3. ${text.heading.queue}`, "", text.queue.noScore];
  const rows = (list: { label: string; value: string | string[] }[]) => list.flatMap(({ label, value }) => (Array.isArray(value) ? [`  - ${label}:`, ...value.map((one) => `    - ${code(one)}`)] : [`  - ${label}: ${code(value)}`]));
  let number = 0;
  return [
    `## 3. ${text.heading.queue}`, "", text.queue.help(day(data.today)), "",
    ...all.flatMap(({ horizon, tasks }) => [
      `### ${t(`report.horizon.${horizon}`)}`, "",
      ...(!tasks.length ? [t("report.horizonEmpty"), ""] : tasks.flatMap(({ task, waits, guide }) => {
        const isAsked = !!task.topicId || task.reasons.some((one) => one.code === TOPIC_CODE);
        const place = !isAsked && (task.place === "" || task.place === "/") ? guide.place : code(guide.place);
        return [
          `#### ${++number}. ${guide.title}`, "",
          `- ${text.queue.place}: ${place}`,
          `- ${text.queue.state}: ${t(`tasks.state.${task.state}`)}. ${t(`report.phase.${task.phase}`)} (${task.phase}). ${t(`tasks.effort.${task.effort}`)}. ${t(`tasks.owner.${task.owner}`)}.`,
          ...(waits ? [`- ${t(`report.waits.${waits}`)}`] : []),
          "", guide.why, "",
          `**${text.queue.found}**`, "",
          ...guide.reasons.flatMap((one, i) => [
            // The name of a contradiction carries a word of the website.
            `- ${(REGISTER_CODES as readonly string[]).includes(task.reasons[i].code) ? code(one.name) : one.name} (${one.evidence}; ${one.measured})`,
            ...rows(one.details), ...(one.pages.length ? rows([{ label: t("audit.pagesTitle"), value: one.pages }]) : []), ...(one.settles ? [`  - ${one.settles}`] : []),
          ]),
          "", `**${t("tasks.what")}**`, "", ...(guide.guess ? [`${text.queue.guess}: ${guide.guess}`, ""] : []), guide.what, "",
          ...(guide.today.length ? [`**${text.queue.values}**`, "", ...rows(guide.today).map((line) => line.slice(2)), ""] : []),
          ...(guide.fresh.length ? [`**${text.queue.fresh}**`, "", ...rows(guide.fresh).map((line) => line.slice(2)), ""] : []),
          ...(guide.ask ? [`**${text.queue.ask}:** ${guide.ask.question}`, ""] : []),
          `**${t("tasks.where")}**`, "", ...guide.where.map((step, i) => `${i + 1}. ${step}`), "",
          `**${t("tasks.check")}**`, "", ...guide.check.map((one) => `- ${one}`), "",
        ];
      })),
    ]),
  ];
}

const ORDER = ["confirmed", "hypothesis", "needs_access", "unknown", "noted", "good"] as const;
function labelOf({ state, rawId }: NonNullable<BriefData["access"]>[number]): (typeof ORDER)[number] {
  // Without a stored answer a problem is a guess, whatever the check says.
  if (state === "wrong") return rawId ? "confirmed" : "hypothesis";
  return ({ maybe: "hypothesis", access: "needs_access", unknown: "unknown", note: "noted", good: "good" } as const)[state];
}

function access({ text, t, format, day, data }: Context) {
  const { access: checks, scored, zero, site } = data;
  const points = scored?.stages.find(({ stage }) => stage === 3)?.points;
  const rows = (checks ?? []).map((check) => ({ check, label: labelOf(check) })).sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label));
  return [
    `## 4. ${text.heading.access}`, "",
    ...(!checks ? [text.access.none] : [
      text.access.help(day(zero.at)), ...(points == null ? [] : ["", text.access.points(format.number(points))]), "",
      ...rows.flatMap(({ check, label }) => [
        `- ${codeName(check.code, t)}: ${text.access.state[label]}`,
        ...(label === "good" ? [] : [
          ...detailsIn(check, { t, format, language: site.language }).flatMap(({ label: name, value }) => (Array.isArray(value) ? [`  - ${name}: ${value.map(code).join(", ")}`] : [`  - ${name}: ${code(value)}`])),
          ...(check.routes.length ? [`  - ${t("audit.pagesTitle")}: ${check.routes.map(code).join(", ")}`] : []),
        ]),
      ]),
    ]),
  ];
}

const competitors = ({ text, data }: Context) => [
  `## 5. ${text.heading.competitors}`, "",
  ...(!data.competitors.length ? [text.competitors.none] : [text.competitors.help, "", ...data.competitors.map(({ name, host }) => `- ${code(name)}${host ? `: ${code(`https://${host}`)}` : ""}`)]),
];

/** The phases the open tasks point to, and the two with the prompts, which stand in every brief. */
export const phasesOf = (tasks: Pick<TaskRow, "phase" | "state">[]) => PHASES.filter((phase) => phase === "F3" || phase === "F7" || tasks.some((one) => one.phase === phase && one.state !== "done"));

function phases({ text, locale, data }: Context) {
  const { site } = data;
  const regions = new Intl.DisplayNames(locale, { type: "region" });
  const market = [site.city, site.country && (regions.of(site.country) ?? site.country)].filter(Boolean).join(", ");
  const filled = {
    address: code(site.address),
    brand: site.brand ? code(site.brand) : text.blank("brand"),
    market: market ? code(market) : text.blank("market"),
    language: site.language ?? "",
    services: site.services.length ? code(site.services.join(", ")) : text.blank("services"),
  };
  const instruction = instructionOf(data);
  const more: Partial<Record<PhaseKey, string[]>> = {
    F3: [text.reviewersHelp, "", ...text.reviewers(filled).flatMap(({ name, prompt }) => [`#### ${name}`, "", `> ${prompt}`, ""])],
    F4: [...table(text.decisions.columns, [["D1", text.decisions.example, "…", "…"]]), ""],
    F5: ["```ts", text.model, "```", ""],
    F7: [...text.qa(filled).map((line) => `> ${line}\n>`), ""],
  };
  return [
    `## 6. ${text.heading.phases}: ${phasesOf(data.tasks).join(", ")}`, "",
    ...phasesOf(data.tasks).flatMap((key) => {
      const phase = text.phases[key];
      return [
        `### ${key}. ${phase.title}`, "", `**${text.labels.goal}:** ${phase.goal}`, "",
        `**${text.labels.steps}**`, "", ...phase.steps.map((one, i) => `${i + 1}. ${one}`), "",
        `**${text.labels.where}**`, "", ...phase.where[instruction].map((one) => `- ${one}`), "",
        ...(more[key] ?? []),
        `**${text.labels.gate}:** ${phase.gate}`, "",
      ];
    }),
  ];
}

const antiPatterns = ({ text }: Context) => [`## 7. ${text.heading.antiPatterns}`, "", ...text.antiPatterns.map((one) => `- ${one}`)];

function notChecked({ text, t, data, day }: Context) {
  const { isScored, stages, gaps, checks, accesses, isAsked } = data.gaps;
  const parts: [string, string[]][] = [
    [t("report.unscored"), !isScored ? [t("report.nothingScored")] : stages.map((stage) => t("report.stageOf", { stage, name: t(`score.stage.${stage}`) }))],
    [t("report.gaps"), isAsked ? gaps.map((one) => gapText(one, t)) : [t("report.nobodyAsked")]],
    [t("report.unread"), checks.map((one) => codeName(one, t))],
    [t("report.accessTitle"), accesses.map((key) => `${t(`report.access.${key}.name`)}: ${t(`report.access.${key}.what`)}`)],
    [t("report.done.title"), data.done.map((one) => `${t(`report.done.item.${one.item}`)}: **${t(`report.done.state.${one.state}`)}**. ${t(`report.done.note.${one.note}`, one.values)} (${t(`report.done.asOf.${one.asOf}`, { when: day(one.at) })})`)],
  ];
  return [`## 8. ${text.heading.notChecked}`, "", text.notChecked, "", ...parts.filter(([, rows]) => rows.length).flatMap(([title, rows]) => [`### ${title}`, "", ...rows.map((row) => `- ${row}`), ""])];
}

const MAKE: Record<BriefSection, (context: Context) => string[]> = { header, facts, questions, queue, access, competitors, phases, antiPatterns, notChecked };

export function sectionsOf(data: BriefData, words: Words): Record<BriefSection, string> {
  const day = (date: Date) => words.format.dateTime(date, { dateStyle: "long", timeZone: data.site.timeZone });
  const context: Context = { ...words, data, text: words.locale.startsWith("pl") ? pl : en, day, facts: sorted(data.register) };
  return Object.fromEntries(BRIEF_SECTIONS.map((key) => [key, MAKE[key](context).join("\n").trim()])) as Record<BriefSection, string>;
}
export const briefOf = (data: BriefData, words: Words) => `${Object.values(sectionsOf(data, words)).join("\n\n")}\n`;
