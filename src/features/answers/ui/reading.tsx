import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { Verdict } from "@/platform/db/answer-kinds";
import { reasonText } from "@/platform/providers/reasons";
import type { AnswerNow, StatementNow } from "../analysis/judged";
import { Decide, Rule } from "./corrections";

/** The colours of the bar over all statements: of another firm is no verdict about this one. */
const MARK = { correct: "success", stale: "danger", incomplete: "warning", invented: "danger", collision: "neutral" } as const satisfies Record<Verdict, string>;

/** The verdict in a word. */
export function VerdictBadge({ verdict, unchecked }: Pick<StatementNow, "verdict" | "unchecked">) {
  const t = useTranslations("analysis");
  return verdict ? <Badge variant={MARK[verdict]}>{t(`choices.${verdict}`)}</Badge> : <Badge variant="neutral">{t(unchecked === "not_ours" ? "notOurs" : "toCheck")}</Badge>;
}
/** Why there is no verdict. */
export function Why({ verdict, unchecked }: Pick<StatementNow, "verdict" | "unchecked">) {
  const t = useTranslations("analysis");
  return !verdict && unchecked && unchecked !== "not_ours" ? <p className="text-text-secondary">{t(`unchecked.${unchecked}`)}</p> : null;
}

/** Who gave the verdict: a proposal of the model is told apart from the word of a person. */
export function DecidedBy({ decided, timeZone }: { decided: StatementNow["decided"]; timeZone: string }) {
  const [t, format] = [useTranslations("analysis"), useFormatter()];
  return <span className="text-xs text-muted-foreground">{decided ? t("decidedBy", { name: decided.by, when: format.dateTime(decided.at, { dateStyle: "medium", timeZone }) }) : t("proposal")}</span>;
}

/** What was read in one answer: whether it speaks of the firm, how, and each fact next to the register. */
export function Reading({ siteId, answer, timeZone, language, about }: { siteId: string; answer: AnswerNow; timeZone: string; language: string; /** The answer in words, for a screen reader. */ about: string }) {
  const [all, t] = [useTranslations(), useTranslations("analysis")];
  const { outcome, problem, quote, statements, isUs } = answer;
  const { standing, list, recommended, place, cited, found } = outcome;
  if (standing === "unread") return <p className="text-sm">{problem ? t("notRead", { reason: reasonText(all, problem) }) : t("notReadYet")}</p>;
  const lines = [
    standing === "ours" && t(recommended ? "says.recommended" : outcome.described ? "says.described" : "says.named"),
    place !== null && t("says.place", { place, of: list.length }),
    cited ? t("says.cited") : found ? t("says.found") : t("says.notCited"),
    !list.length && standing !== "refused" && t("says.nobody"),
  ].filter((line) => line !== false);
  return (
    <div className="grid gap-4" data-row tabIndex={-1}>
      <div className="grid justify-items-start gap-2 text-sm">
        <p className="font-medium">{t(`standing.${standing}`)}</p>
        <p className="text-text-secondary">{lines.join(" ")}</p>
        {quote && <p lang={language} className="text-text-secondary [overflow-wrap:anywhere]">{t("quoted", { quote })}</p>}
        {list.length > 0 && <p className="[overflow-wrap:anywhere]">{t("offers", { count: list.length })} <span lang={language}>{list.join(", ")}</span></p>}
        {isUs !== null && <p className="text-xs text-muted-foreground">{t(isUs ? "ruledUs" : "ruledNotUs")}</p>}
        {(isUs !== null || standing !== "absent") && standing !== "refused" && <Rule siteId={siteId} answerId={answer.id} about={about} isUs={isUs} />}
      </div>
      {statements.length > 0 && (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium">{t("statements")}</h3>
          <ul className="grid">
            {statements.map((one, i) => (
              <li key={i} data-row tabIndex={-1} className="grid gap-2 border-b border-border py-3 text-sm">
                <Said one={one} language={language} />
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><VerdictBadge {...one} /><DecidedBy decided={one.decided} timeZone={timeZone} /></div>
                <Why {...one} />
                <Decide siteId={siteId} statements={[{ answerId: answer.id, key: one.key }]} about={`${about}, ${one.value}`} verdict={one.verdict} isPrice={one.type === "price"} decided={!!one.decided} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** What an answer says and what the register says, one under the other. */
export function Said({ one, language }: { one: Pick<StatementNow, "type" | "value" | "quote" | "known" | "priceOf">; language: string }) {
  const [all, t] = [useTranslations(), useTranslations("analysis")];
  const { type, value, quote, known, priceOf } = one;
  const kind = type === "rating" || type === "reviews" ? t(`kinds.${type}`) : all(`register.types.${type}`);
  return (
    <div className="grid gap-0.5 [overflow-wrap:anywhere]">
      <span className="text-xs text-muted-foreground first-letter:uppercase">{priceOf && priceOf !== "firm" ? t(`choices.${priceOf}`) : kind}</span>
      <p className="font-medium" lang={language}>{value}</p>
      {quote !== value && <p className="text-text-secondary" lang={language}>{t("quoted", { quote })}</p>}
      {known && <p className="text-text-secondary">{t("registerSays", { value: [known.subject, known.value].filter(Boolean).join(": ") })}</p>}
    </div>
  );
}
