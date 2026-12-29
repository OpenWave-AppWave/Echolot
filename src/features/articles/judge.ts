import { type ArticleFigures, type ArticleSeen, type ArticleVerdict, VERDICT_DAYS } from "@/platform/db/article-schema";
import { verdictsOf } from "@/platform/db/articles";

const DAY = 86_400_000;
/** The verdict that is due and not given yet: the later one when both are. */
export const dueVerdict = (publishedAt: Date, verdicts: ArticleVerdict[], now = new Date()) =>
  VERDICT_DAYS.findLast((day) => now.getTime() - publishedAt.getTime() >= day * DAY && !verdictsOf({ verdicts, publishedAt }).some((one) => one.day >= day)) ?? null;

/** One word about an article. What was not read is no reason for any of them. `rival`: another page of ours that stands in Google for its phrases. `outcome`: what our own visit saw at its address. */
export function verdictOf(day: ArticleVerdict["day"], { index, firstTen, clicks, cited, visits }: ArticleFigures, rival: string | null, outcome: ArticleSeen["outcome"]): Pick<ArticleVerdict, "word" | "why" | "with"> {
  const plain = (word: ArticleVerdict["word"], why: ArticleVerdict["why"] = null) => ({ word, why, with: null });
  if (outcome === "missing" || outcome === "elsewhere") return plain("improve", "gone");
  const used = [firstTen?.hits, clicks?.count, cited?.hits, visits?.count];
  if (used.some((one) => !!one)) return plain("works");
  if (index === "out") return plain("improve", "not_indexed");
  if (rival) return { word: "join", why: null, with: rival };
  const isRead = used.some((one) => one !== undefined);
  if (day === 28) return plain(isRead || index ? "too_early" : "unknown");
  // That Google holds it does not say whether anybody uses it.
  return isRead ? plain("improve", "not_seen") : plain("unknown");
}
