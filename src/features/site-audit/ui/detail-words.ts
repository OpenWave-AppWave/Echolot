import type { getFormatter, getTranslations } from "next-intl/server";
import type { Platform } from "@/platform/db/answer-kinds";
import type { ResultKind } from "../outside/page-kind";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;
type Format = Awaited<ReturnType<typeof getFormatter>>;
/** One thing a check has seen, in words. A list stays a list, so that a screen and a text to copy can both lay it out. */
export type Detail = { key: string; label: string; value: string | string[]; /** Its words are those of the website, or of the tool. */ lang?: string };

/** Amounts and words of the website, in its own language. */
const IN_LANGUAGE = ["headings", "phrases", "titles", "gone", "sentences", "tried"];
/** Details whose values are codes with a text of their own. */
const CODED = { elements: "elements", proposed: "elements", features: "features", pagesMissing: "ownPages", lacks: "ownPages" } as const;
const YES = ["bingbot", "inBing", "onMapOnly", "mixed"];
/** Good for something found, not for nothing found: the screen says what and how often. */
export const COUNTED = ["own_cited", "ahead_of_cited"];
/** Not shown: the first says how the page answered, `routes` has a place of its own, the rest tell the queue which service and page a line is about. */
const HIDDEN = ["status", "services", "types", "at", "routes", "settledBy", "misread"];

/** What a check has seen, as it stores it. `language`: the one of the website. */
export function detailsIn({ code, details }: { code: string; details: Record<string, unknown> }, { t: root, format, language }: { t: T; format: Format; language: string | null }): Detail[] {
  const t = (key: string, values?: Record<string, string | number>) => root(`audit.${key}`, values);
  const wordOf = (key: string, one: string) => {
    if (key === "of") return one === "robots" ? t("everybody") : one;
    if (key === "kinds") return t(`resultKinds.${one as ResultKind}`);
    if (key === "missing" || key === "fields") return t(`listingFields.${one}`);
    if (key in CODED) return t(`${CODED[key as "features"]}.${one}`);
    if (key === "platforms") return root(`answers.platform.${one as Platform}`);
    return key === "amounts" ? one.toUpperCase() : one;
  };
  /** Amounts of money in the way of the person's language; titles of the page tool by their own names. */
  const worded = (key: string, one: string) => {
    if (key === "contradicted") {
      // `store|moment|what it shows`, as the rule about opposite readings keeps it.
      const [store, at, ...shown] = one.split("|");
      return `${t(`stores.${store}`)}, ${format.dateTime(new Date(at), { dateStyle: "medium" })}: ${shown.join("|")}`;
    }
    if (key === "prices") return one.replace(/(?<![\w./-])\d+(?:\.\d+)?(?= [A-Z]{3}\b)/g, (amount) => format.number(Number(amount)));
    return code === "meta_guidance" ? one.replace(/^(title|description):/, (_, name: string) => `${t(`pageSheet.${name}`)}:`) : wordOf(key, one);
  };
  const said = (key: string, value: string | number | string[]): string | string[] => {
    if (key === "blocked") return t(value ? "yes" : "no");
    if (YES.includes(key)) return t(value ? "gate.yes" : "gate.no");
    if (key === "known") return t("noData");
    if (key === "kilobytes" || key === "mainAt") return t("kilobytes", { size: Number(value) });
    if (key === "radius") return t("kilometres", { size: Number(value) });
    if (!Array.isArray(value)) return typeof value === "string" ? (key in CODED ? wordOf(key, value) : value) : format.number(value);
    if (!value.length) return t("nothing");
    return ["of", "kinds", "missing", "fields", "platforms", ...Object.keys(CODED)].includes(key) ? value.map((one) => wordOf(key, one)).join(", ") : value.map((one) => worded(key, one));
  };
  // A number under `of` is how many titles there were, not the bot list: it says, with `compared`, "X of Y".
  const { of, compared, ...rest } = details;
  return Object.entries(typeof of === "number" ? { ...rest, compared: t("of", { count: Number(compared), all: of }) } : details)
    .filter(([key]) => !HIDDEN.includes(key))
    .map(([key, value]) => ({
      key,
      label: t(code === "ahead_of_cited" ? "details.ahead" : `details.${key}`),
      value: said(key, value as string | number | string[]),
      lang: code === "accessibility" && key === "found" ? "en" : IN_LANGUAGE.includes(key) ? (language ?? undefined) : undefined,
    }));
}
