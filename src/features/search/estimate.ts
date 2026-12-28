/** How much one list of new topics asks for at most. */
export const LIMITS = {
  services: 10, rivals: 5, phrases: 700, results: 200, ideas: 200, matches: 50, related: 50, gap: 100,
  /** A topic that a member typed. */
  typed: { ideas: 100, matches: 100, related: 100, phrases: 100, results: 20 },
};

/** The price list of the provider on 2026-12-27: a request of its database and each of its rows, and a page of results from the queue. */
const [REQUEST, ROW, RESULTS] = [0.012, 0.00012, 0.0018];
const asked = (requests: number, rows: number, results: number) => requests * REQUEST + rows * ROW + results * RESULTS;

/** What a list costs at most, in USD, before the sorting of new questions by a model. */
export function keywordsEstimate(isTyped: boolean): number {
  const { services, rivals, typed } = LIMITS;
  return isTyped
    ? asked(4, typed.ideas + typed.matches + typed.related + typed.phrases, typed.results)
    : asked(2 + 2 * services + rivals, LIMITS.ideas + services * (LIMITS.matches + LIMITS.related) + rivals * LIMITS.gap + LIMITS.phrases, LIMITS.results);
}
