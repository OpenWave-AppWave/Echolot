import Link from "next/link";
import type { RoundView } from "@/lib/comparison";
import { roundWords } from "./round-words";

/** Where the round is, in one line that leads to its page: the day of the result once its tasks are closed, else how many are done. A day that has passed, or one that something holds, is not promised. */
export async function RoundLine({ siteId, round: { number, state, tasks, held, dueAt, result }, now = new Date() }: { siteId: string; round: RoundView; now?: Date }) {
  const { t, short } = await roundWords(siteId);
  const day = result?.at ?? (state === "waiting" && !held && dueAt && dueAt > now ? dueAt : null);
  return (
    <Link href={`/sites/${siteId}/round`} className="inline-flex min-h-6 items-center justify-self-start text-xs text-text-secondary underline underline-offset-4" data-testid="round-line">
      {day ? `${t("rounds.road.result")}: ${short(day)}` : t("overview.roundLine", { number, done: tasks.filter(({ closed }) => closed === "done").length, of: tasks.length })}
    </Link>
  );
}
