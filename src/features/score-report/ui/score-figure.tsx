import { getFormatter, getTranslations } from "next-intl/server";
import { Figure } from "@/components/figure";
import type { LevelsView } from "@/lib/comparison";
import { asUnit, Change, NumberLink } from "@/platform/shell/calm";
import { stageOf } from "@/features/site-audit";
import { repairOf, resultNow, scoreSheetAt, stagesText, WayToTask } from "./site-result";

type Search = Record<string, string | string[] | undefined>;

/** The score as one large figure. Its sheet is drawn by the stages, which stand on the same page. */
export async function ScoreFigure({ siteId, search, levels }: { siteId: string; search: Search; levels?: LevelsView | null }) {
  const [t, { live, uncounted, scored }] = await Promise.all([getTranslations(), resultNow(siteId)]);
  if (!live && !scored && !uncounted) return null;
  const label = t("metrics.site_score.name");
  const counted = !live && !uncounted ? scored : null;
  if (!counted) return <Figure size="lg" label={label} value={null} note={t(live ? "score.live" : "overview.notAllChecked")} />;
  const { score } = counted;
  const href = scoreSheetAt(siteId, stageOf(search));
  // Without a score the sheet says which stages have no points.
  if (score === null) return <Figure size="lg" label={label} value={<NumberLink metric="site_score" href={href} label={label} value={t("audit.noData")}><span className="text-muted-foreground">—</span></NumberLink>} note={t("overview.notAllChecked")} />;
  // A trial and point zero have nothing before them.
  const moved = counted.kind === "cycle" ? levels?.score : null;
  const isWord = moved && (moved.sinceZero === "better" || moved.sinceZero === "worse");
  return (
    <Figure
      size="lg"
      label={label}
      value={<NumberLink metric="site_score" href={href} label={label} value={t("overview.outOf", { score })}>{t.rich("overview.large.outOf", { score, unit: asUnit })}</NumberLink>}
      note={moved && <Change side={moved.sinceZero} said={isWord ? `${t("compared.pointsSaid", { word: t(`compared.${moved.sinceZero!}`), then: moved.zero!, now: moved.now! })} ${t("compared.zero")}` : undefined} />}
    />
  );
}

/** When the score of the large figure was measured. Null: that figure has no number. */
export async function scoredAt(siteId: string) {
  const { live, uncounted, scored } = await resultNow(siteId);
  return !live && !uncounted && scored && scored.score !== null ? scored.at : null;
}

/** One line under the figures when the score got worse, against point zero or else the measurement before: both numbers, the likely reason and the way to the task that repairs it. */
export async function ScoreWorse({ siteId, levels }: { siteId: string; levels?: LevelsView | null }) {
  const [t, format, { live, uncounted, scored, work }] = await Promise.all([getTranslations(), getFormatter(), resultNow(siteId)]);
  if (live || uncounted || scored?.kind !== "cycle" || !levels) return null;
  const { score, levels: stages } = levels;
  const since = score.sinceZero === "worse" ? "sinceZero" : score.sincePrevious === "worse" ? "sincePrevious" : null;
  if (!since) return null;
  const fell = stages.filter((one) => one[since] === "worse").map(({ stage }) => stage);
  const repair = repairOf(work, fell);
  return (
    <p className="text-sm" data-testid="score-worse">
      {t("overview.worseScore", { name: t("metrics.site_score.name"), then: (since === "sinceZero" ? score.zero : score.previous)!, now: score.now! })}
      {since === "sincePrevious" && <> ({t("compared.previous")})</>}{" "}
      {stagesText(fell, t, format)}
      {repair && <> <WayToTask siteId={siteId} task={repair} t={t} /></>}
    </p>
  );
}
