import Link from "next/link";
import { Figure } from "@/components/figure";
import { type ProfileStep, StageProfile } from "@/components/stage-profile";
import { TimelineEntry, TimelineList } from "@/components/timeline-list";
import { codeName } from "@/features/score-report";
import type { LevelsView } from "@/lib/comparison";
import { Closed } from "@/platform/shell/explain";
import type { RoundWords } from "./round-words";

/** The levels won and lost, the best score so far and the milestones, closed until they are asked for. */
export function Levels({ view: { levels, score, milestones }, words: { t, format, timeZone } }: { view: LevelsView; words: RoundWords }) {
  const day = (at: Date) => format.dateTime(at, { dateStyle: "medium", timeZone });
  const names = (codes: string[]) => format.list([...new Set(codes.map((code) => codeName(code, t)))]);
  const steps = levels.map(({ stage, now, isWon, lost, missing }): ProfileStep => {
    const about = { key: `${stage}`, name: t(`score.stage.${stage}`) };
    // A level that nobody could read again is neither won nor lost.
    if (now === null) return { ...about, verdict: null, reason: t("levels.unread") };
    const reason = isWon ? "" : lost ? (lost.why.length ? t("levels.lost", { when: day(lost.at), list: names(lost.why) }) : t("levels.lostUnknown", { when: day(lost.at) })) : missing.length ? t("levels.open", { list: names(missing) }) : "";
    return { ...about, verdict: t(isWon ? "levels.won" : "levels.openUnknown"), tone: isWon ? "success" : lost ? "danger" : "warning", score: { points: now, of: 3 }, reason };
  });
  return (
    <div data-testid="levels">
      <Closed title={t("levels.title")}>
        <Figure label={t("metrics.site_score.name")} value={score.now === null ? null : format.number(score.now)} note={score.best && t("levels.best", { score: score.best.score, when: day(score.best.at) })} />
        <StageProfile label={t("levels.title")} steps={steps} />
        <section className="grid max-w-2xl gap-3">
          <h3 className="text-sm font-medium">{t("levels.milestones")}</h3>
          {!milestones.length ? <p className="text-sm text-text-secondary">{t("levels.none")}</p> : (
            <TimelineList label={t("levels.milestones")}>
              {milestones.map(({ key, at, isFromStart, href }) => (
                <TimelineEntry
                  key={key}
                  at={at.toISOString()}
                  time={day(at)}
                  marker={isFromStart ? "neutral" : "success"}
                  title={<>{t(`levels.milestone.${key}`)}{isFromStart && <span className="text-text-secondary">, {t("levels.fromStart")}</span>}{" "}<Link href={href} className="inline-flex min-h-6 items-center underline underline-offset-4">{t("levels.proof")}<span className="sr-only">: {t(`levels.milestone.${key}`)}</span></Link></>}
                />
              ))}
            </TimelineList>
          )}
        </section>
      </Closed>
    </div>
  );
}
