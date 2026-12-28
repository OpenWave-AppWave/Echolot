import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { Demand, QuestionSource } from "@/platform/db/question-kinds";

type From = { source: QuestionSource; sourceText: string; demand: Demand | null };

/** Says where a question comes from and how often its phrase is searched: where, by whom counted and when read. */
export function useSource() {
  const t = useTranslations("questions");
  const format = useFormatter();
  const regions = new Intl.DisplayNames(useLocale(), { type: "region" });
  const month = ({ year, month: at }: { year: number; month: number }) => format.dateTime(new Date(Date.UTC(year, at - 1, 15)), { month: "long", year: "numeric", timeZone: "UTC" });
  return ({ source, sourceText, demand }: From) => {
    const from = t(`sources.${source}`, { text: sourceText });
    if (!demand) return source === "phrase" ? `${from}; ${t("noDemand")}` : from;
    const values = { phrase: demand.phrase, median: demand.median, months: demand.months, country: regions.of(demand.country) ?? demand.country, when: format.dateTime(new Date(demand.at), { dateStyle: "medium" }) };
    const odd = demand.odd.length > 0 ? ` ${t("odd", { months: format.list(demand.odd.map(month)) })}` : "";
    return `${from}. ${t(demand.phrase === sourceText.toLowerCase() ? "demand" : "demandOf", values)}.${odd}`;
  };
}

export function SourceLine(one: From) {
  return <p className="text-xs text-text-secondary [overflow-wrap:anywhere]">{useSource()(one)}</p>;
}

/** A question, which opens where it comes from. */
export function Sourced({ text, language, from }: { text: string; language: string; from: From }) {
  return (
    <details className="min-w-0">
      <summary className="cursor-pointer py-1 text-sm font-medium [overflow-wrap:anywhere]"><span lang={language}>{text}</span></summary>
      <SourceLine {...from} />
    </details>
  );
}
