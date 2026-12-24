import type { getFormatter, getTranslations } from "next-intl/server";
import { type Detail, detailsIn } from "@/features/site-audit";
import type { TaskReason } from "@/platform/db/schema";
import { settledBy } from "../guide";
import { checkOf, REGISTER_CODES, SYMPTOM_CODES, TOPIC_CODE } from "../matters";
import type { TaskNow, TaskRow } from "../read";

export type T = Awaited<ReturnType<typeof getTranslations<never>>>;
export type Format = Awaited<ReturnType<typeof getFormatter>>;
export type Words = { t: T; format: Format; timeZone: string; language: string | null };

const has = (list: readonly string[], code: string) => list.includes(code);
const listOf = (value: unknown) => (Array.isArray(value) ? value.filter((one) => typeof one === "string") : []);

/** The words of a task. A guess is something to check, not something to do on the website. */
export function titleOf({ matter, isGuess }: Pick<TaskRow, "matter" | "isGuess">, t: T): string {
  const title = t(`tasks.matter.${matter}.title`);
  return isGuess ? t("tasks.guess", { title }) : title;
}
export function placeName({ place, area, reasons, topicId }: Pick<TaskRow, "place" | "area" | "reasons" | "topicId">, t: T): string {
  const asked = reasons.find(({ code }) => code === TOPIC_CODE)?.details.question;
  if (topicId || asked) return t("tasks.question", { question: typeof asked === "string" ? asked : place });
  if (place === "") return t(area === "off_site" ? "tasks.offSite" : "tasks.wholeSite");
  return place === "/" ? t("audit.home") : place;
}
/** The name of what was found, in the words of the screen that shows it. */
export function foundName({ code, details }: Pick<TaskReason, "code" | "details">, t: T): string {
  if (code === TOPIC_CODE) return t("tasks.matter.answer_question.title");
  if (has(SYMPTOM_CODES, code)) return t(`tasks.symptom.${code}`);
  if (has(REGISTER_CODES, code)) return t(`register.codes.${code}`, { subject: (details.subject as string | null | undefined) ?? "–" });
  return codeName(code, t);
}
export const codeName = (code: string, t: T): string => t(t.has(`score.code.${code}`) ? `score.code.${code}` : `audit.checks.${code}.name`);

type Reason = { key: string; name: string; what: string | null; evidence: string; isGuess: boolean; measured: string; settles: string | null; details: Detail[]; pages: string[] };

/** Two versions of one thing: they stand in the part that says what to change. */
function todayOf({ code, details }: TaskReason, { t, format, language }: Words): Detail[] {
  const sides = (Array.isArray(details.sides) ? details.sides : []) as { value: string; address: string | null }[];
  if (sides.length) return [{ key: "sides", label: t("tasks.detail.values"), value: sides.map(({ value, address }) => (address ? `${value}, ${address === "/" ? t("audit.home") : address}` : value)) }];
  if (has(SYMPTOM_CODES, code)) return listOf(details.wrong).length ? [{ key: "wrong", label: t("tasks.detail.wrong"), value: listOf(details.wrong) }] : [];
  const both = Object.fromEntries(Object.entries(details).filter(([key]) => key === "prices" || key === "wrong"));
  return detailsIn({ code, details: both }, { t, format, language });
}

function detailsOf(reason: TaskReason, { t, format, language }: Words): Detail[] {
  const { code, details } = reason;
  if (code === TOPIC_CODE) {
    const { missing, demand, vacant } = details as { missing?: string | null; demand?: number | null; vacant?: { hits: number; of: number } | null };
    return [
      ...(missing ? [{ key: "missing", label: t("tasks.detail.missing"), value: missing === "no_fact" || missing === "buried" ? t(`audit.questions.${missing}`) : missing }] : []),
      ...(demand != null ? [{ key: "demand", label: t("tasks.detail.demand"), value: format.number(demand) }] : []),
      ...(vacant ? [{ key: "vacant", label: t("tasks.detail.vacant"), value: t("tasks.vacant", vacant) }] : []),
    ];
  }
  if (has(SYMPTOM_CODES, code)) {
    const { platforms, hosts } = details;
    return [
      ...(listOf(platforms).length ? [{ key: "platforms", label: t("tasks.detail.platforms"), value: listOf(platforms).map((one) => t(`answers.platform.${one}`)).join(", ") }] : []),
      ...(listOf(hosts).length ? [{ key: "hosts", label: t("tasks.detail.hosts"), value: listOf(hosts) }] : []),
    ];
  }
  if (has(REGISTER_CODES, code)) return [];
  return detailsIn({ code, details: Object.fromEntries(Object.entries(details).filter(([key]) => key !== "prices" && key !== "wrong")) }, { t, format, language });
}

function reasonOf(reason: TaskReason, place: string, words: Words): Reason {
  const { t, format, timeZone } = words;
  const { code, details, evidence, tool, measuredAt } = reason;
  const isGuess = evidence === "hypothesis";
  const settles = has(REGISTER_CODES, code) ? "owner_says" : `${details.settledBy}`;
  const pages = listOf(details.routes).filter((one) => one !== place);
  const when = format.dateTime(new Date(measuredAt), { dateStyle: "medium", timeStyle: "short", timeZone });
  return {
    key: code,
    name: foundName(reason, t),
    what: has(SYMPTOM_CODES, code) ? t("tasks.hits", { hits: Number(details.hits), of: Number(details.of) }) : t.has(`audit.checks.${code}.what`) ? t(`audit.checks.${code}.what`) : null,
    evidence: t(`tasks.evidence.${evidence}`),
    isGuess,
    measured: tool ? t("tasks.measured", { tool: t(t.has(`tasks.tool.${tool}`) ? `tasks.tool.${tool}` : `audit.tool.${tool}`), when }) : when,
    settles: isGuess ? t("tasks.settles", { how: t(t.has(`audit.settledBy.${settles}`) ? `audit.settledBy.${settles}` : "audit.settledBy.another_measurement") }) : null,
    details: detailsOf(reason, words),
    // What the two versions name is not named twice.
    pages: Array.isArray(details.sides) ? [] : pages,
  };
}

/** The four parts of a task in words, the same for the screen and for the text to copy. */
export function guideOf({ task, site, facts }: Pick<TaskNow, "task" | "site" | "facts">, words: Words) {
  const { t } = words;
  const of = (part: string) => `tasks.matter.${task.matter}.${part}`;
  const { fresh, question } = settledBy(task, facts);
  const own = site.platform && t.has(of(`where_${site.platform}`)) ? of(`where_${site.platform}`) : null;
  const ask = t.has(of("ask")) ? t(of("ask")) : null;
  const needsAnswer = ask !== null && (question !== null || !fresh.length);
  return {
    title: titleOf(task, t),
    place: placeName(task, t),
    why: t(of("why")),
    // The same code may stand in a task more than once, one for each price.
    reasons: task.reasons.map((one, i) => ({ ...reasonOf(one, task.place, words), key: `${one.code}-${i}` })),
    guess: task.isGuess ? t("tasks.guessWhat") : null,
    what: t(of("what")),
    today: task.reasons.flatMap((one, i) => todayOf(one, words).map((each) => ({ ...each, key: `${each.key}-${i}` }))),
    fresh: fresh.map(({ type, subject, value }) => ({ label: t("tasks.fresh", { name: subject ?? t(`register.types.${type}`) }), value, subject })),
    ask: needsAnswer ? { question: ask, help: t(question === "several" ? "tasks.askTwo" : question === "missing" ? "tasks.askHelp" : "tasks.askOpen") } : null,
    where: t(own ?? of("where")).split("\n"),
    /** Better steps exist, but nobody has said what the website is built with. */
    isNeutral: !site.platform && t.has(of("where_wordpress")),
    check: [...new Set(task.reasons.map(({ code }) => checkOf(code)))].map((by) => t(`tasks.checkBy.${by}`)),
  };
}
export type Guide = ReturnType<typeof guideOf>;

/** Words of a website on one line and without the signs that would make a link or a tag of them. */
const plain = (text: string) => text.replace(/\s+/g, " ").replace(/[\\<[`]/g, "\\$&").trim();
const line = ({ label, value }: Pick<Detail, "label" | "value">, indent = "") => (Array.isArray(value) ? [`${indent}- ${plain(label)}:`, ...value.map((one) => `${indent}  - ${plain(one)}`)] : [`${indent}- ${plain(label)}: ${plain(value)}`]);

/** The four parts for somebody else, who does not see the app. */
export function markdownOf(guide: Guide, host: string, t: T): string {
  return [
    `# ${plain(guide.title)}`, "", `${host}. ${plain(guide.place)}`, "",
    `## ${t("tasks.why")}`, "", guide.why, "",
    ...guide.reasons.flatMap(({ name, evidence, measured, what, settles, details, pages }) => [`- **${plain(name)}** (${evidence}; ${measured})`, ...(what ? [`  ${what}`] : []), ...details.flatMap((one) => line(one, "  ")), ...(pages.length ? line({ label: t("audit.pagesTitle"), value: pages }, "  ") : []), ...(settles ? [`  - ${settles}`] : [])]), "",
    `## ${t("tasks.what")}`, "", ...(guide.guess ? [guide.guess, ""] : []), guide.what, "",
    ...(guide.today.length ? [`**${t("tasks.today")}**`, "", ...guide.today.flatMap((one) => line(one)), ""] : []),
    ...(guide.fresh.length ? [...guide.fresh.flatMap((one) => line(one)), ""] : []),
    ...(guide.ask ? [`**${t("tasks.ask")}:** ${guide.ask.question}`, ""] : []),
    `## ${t("tasks.where")}`, "", ...guide.where.map((step, i) => `${i + 1}. ${step}`), "",
    `## ${t("tasks.check")}`, "", ...guide.check.map((one) => `- ${one}`), "", t("tasks.checkLater"), "",
  ].join("\n");
}
