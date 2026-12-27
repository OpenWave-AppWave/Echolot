import { useTranslations } from "next-intl";
import { Panel } from "@/components/panel";
import type { FunnelTone } from "@/components/funnel";
import { Badge } from "@/components/ui/badge";
import { toneOf } from "@/platform/shell/calm";
import { type Judged, partsOf } from "../analysis/figures";
import type { Analysis } from "../analysis/page";
import { WordedFunnel } from "./funnel-words";

/** `word`: whether at least half of the step before is left; null where no verdict may be said. */
export type AnswerStep = { key: "answers" | "named" | "recommended" | "first"; count: number; word: "good" | "bad" | null };

/** More than one question and more than one assistant answered: without that, none is no denial. */
export const isBroad = (all: Pick<Judged, "questionId" | "platform">[]) => [all.map(({ questionId }) => questionId), all.map(({ platform }) => platform)].every((one) => new Set(one).size > 1);

/** A figure says "in none" and rests on one question or one assistant: that denies nothing, so it is too few answers. */
export function isTooFew({ figures, report }: Pick<Analysis, "figures" | "report">, name: Parameters<typeof partsOf>[0]) {
  const value = figures.find((one) => one.name === name)?.searched;
  return value?.state === "known" && !value.fraction.hits && !isBroad(partsOf(name, report.answers, "searched").map(({ one }) => one));
}

/** The way from an answer to a recommendation, counted from the same answers. Null: it cannot be drawn. */
export function answerSteps(figures: Analysis["figures"], isBroad: boolean): AnswerStep[] | null {
  const valueOf = (name: string) => figures.find((one) => one.name === name)?.searched;
  const [named, recommended, first] = [valueOf("buying_presence"), valueOf("answers_recommended"), valueOf("answers_first")];
  // Too few answers for a place: the way ends at the recommendation.
  const known = [named, recommended, ...(first?.state === "rank" ? [] : [first])].map((one) => (one?.state === "known" ? one.fraction : null));
  if (!known.every((one) => one !== null) || !known[0].of || known.some(({ of }) => of !== known[0].of)) return null;
  const counts = [known[0].of, ...known.map(({ hits }) => hits)];
  if (counts.some((count, i) => i > 0 && (count > counts[i - 1] || (!count && !isBroad)))) return null;
  return (["answers", "named", "recommended", "first"] as const).slice(0, counts.length).map((key, i) => {
    const tone = i ? toneOf(counts[i], counts[i - 1], isBroad) : "neutral";
    return { key, count: counts[i], word: tone === "neutral" ? null : tone === "success" ? "good" : "bad" };
  });
}

/** The step before which the most answers are lost, the first one of equals, and how many. Null: none is. */
export function lostAt(steps: AnswerStep[]): { key: Exclude<AnswerStep["key"], "answers">; count: number } | null {
  const drops = steps.slice(1).map(({ key, count }, i) => ({ key, lost: steps[i].count - count }));
  const most = drops.reduce((worst, one) => (one.lost > worst.lost ? one : worst));
  return most.lost && most.key !== "answers" ? { key: most.key, count: most.lost } : null;
}

/** The colours of the way go from blue to green by the order of the steps; a step that loses most of the one before has a mark with a word. */
const TONE: Record<AnswerStep["key"], FunnelTone> = { answers: "stage1", named: "stage3", recommended: "stage4", first: "stage6" };

/** The place of the way while nobody has read the answers. */
export function UnreadFunnel() {
  const t = useTranslations("overview.funnel");
  return <Panel variant="plain" title={t("title")} data-testid="answer-funnel"><p className="text-sm text-text-secondary">{t("unread")}</p></Panel>;
}

/** The way of the buying answers with one sentence on where most of them are lost, or why it is not drawn. */
export function AnswerFunnel({ figures, answers }: { figures: Analysis["figures"]; answers: Analysis["report"]["answers"] }) {
  const t = useTranslations("overview.funnel");
  const steps = answerSteps(figures, isBroad(partsOf("buying_presence", answers, "searched").map(({ one }) => one)));
  const lost = steps && lostAt(steps);
  return (
    <Panel variant="plain" title={t("title")} data-testid="answer-funnel">
      {steps ? (
        <div className="@container grid gap-4">
          {/* Between a phone and a wide page the names of the steps would touch in one shape, so it stays narrow enough to be bars. */}
          <div className="max-w-[31rem] @2xl:max-w-none">
            <WordedFunnel
              label={t("title")}
              words={{ funnelShare: t.raw("share"), funnelStep: t.raw("step"), funnelDroppedLabel: t.raw("dropped") }}
              // On a phone the mark stands before the count, so that all counts end in one line.
              stages={steps.map(({ key, count, word }) => ({ key, count, label: t(key), tone: TONE[key], note: word === "bad" && <Badge variant="danger" className="order-first @lg/funnel:order-none">{t(count ? "bad" : "gone")}</Badge> }))}
            />
          </div>
          <p className="text-sm">{!steps[1].count ? t("noneNamed", { of: steps[0].count }) : lost ? t(`lost.${lost.key}`, { count: lost.count }) : t("lost.none")}</p>
        </div>
      ) : (
        <p className="text-sm text-text-secondary">{t("few")}</p>
      )}
    </Panel>
  );
}
