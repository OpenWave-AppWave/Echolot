import type { TaskMove } from "@/lib/comparison";
import { roundWords } from "./round-words";

/** The figure a task should move, its value today and when that is checked. `isShort`: only the first two, and of which question they are; nothing without a value. */
export async function Moves({ siteId, move, isShort = false }: { siteId: string; move: TaskMove | null | undefined; isShort?: boolean }) {
  if (!move) return null;
  const { t, long, language } = await roundWords(siteId);
  const figure = t(`metrics.${move.metric}.name`);
  const today = move.today?.of ? t("rounds.moves.today", { figure, hits: move.today.hits, of: move.today.of }) : t("rounds.moves.noData", { figure });
  const question = move.question && t.rich("rounds.moves.question", { question: move.question, q: (words) => <span lang={language}>{words}</span> });
  if (isShort) return move.today?.of ? <p className="text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]" data-testid="moves-short">{t("rounds.moves.short", { figure, hits: move.today.hits, of: move.today.of })}{question && <span className="line-clamp-1">{question}</span>}</p> : null;
  return (
    <div className="grid gap-0.5 border-l border-border pl-4 text-sm [overflow-wrap:anywhere]" data-testid="moves">
      <p className="text-xs text-muted-foreground">{t("rounds.moves.label")}</p>
      <p className="font-medium tabular-nums">{today}</p>
      {question && <p className="text-xs text-text-secondary">{question}</p>}
      <p className="text-xs text-text-secondary">{move.checkAt ? t("rounds.moves.on", { date: long(move.checkAt) }) : t(move.isRepeated ? "rounds.moves.after" : "rounds.moves.off")}</p>
    </div>
  );
}
