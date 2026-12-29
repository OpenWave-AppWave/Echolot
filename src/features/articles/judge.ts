import { type ArticleFigures, type ArticleVerdict, VERDICT_DAYS } from "@/platform/db/article-schema";

const DAY = 86_400_000;
/** The verdict that is due and not given yet: the later one when both are. */
export const dueVerdict = (publishedAt: Date, verdicts: ArticleVerdict[], now = new Date()) =>
  VERDICT_DAYS.findLast((day) => now.getTime() - publishedAt.getTime() >= day * DAY && !verdicts.some((one) => one.day >= day)) ?? null;

/** One word about an article. What was not read is no reason for any of them. `rival`: another page of ours that stands in Google for its phrases. */
export function verdictOf(day: ArticleVerdict["day"], figures: ArticleFigures, rival: string | null): Pick<ArticleVerdict, "word" | "why" | "with"> {
  const { index, firstTen, clicks, cited, visits } = figures;
  const plain = (word: ArticleVerdict["word"], why: ArticleVerdict["why"] = null) => ({ word, why, with: null });
  if ([firstTen?.hits, clicks, cited?.hits, visits].some((one) => !!one)) return plain("works");
  if (index === "out") return plain("improve", "not_indexed");
  if (rival) return { word: "join", why: null, with: rival };
  if ([index, firstTen, clicks, cited, visits].every((one) => one === null)) return plain("unknown");
  return day === 28 ? plain("too_early") : plain("improve", "not_seen");
}
