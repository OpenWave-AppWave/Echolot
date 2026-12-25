import type { SiteFlow } from "./flow-data";

/** The way of a new site: each step is saved at once, and coming back opens the first one that is not finished. */
export const PATH_STEPS = ["site", "data", "questions", "audit"] as const;
export type PathStep = (typeof PATH_STEPS)[number];

/** Where a site is on its way. A feature that adds a step adds its condition here, so every screen names the same one. */
export function nextStep({ confirmedAt, questionsApproved, dataSettled }: Pick<SiteFlow["site"], "confirmedAt" | "questionsApproved" | "dataSettled">): { key: PathStep; number: number; of: number } {
  // Connecting data can be done later: once the questions are approved it is not asked for again.
  const key = !confirmedAt ? "site" : questionsApproved ? "audit" : dataSettled ? "questions" : "data";
  return { key, number: PATH_STEPS.indexOf(key) + 1, of: PATH_STEPS.length };
}
