import type { SiteFlow } from "./flow-data";

/** The way of a new site: each step is saved at once, and coming back opens the first one that is not finished. */
type PathStep = "site" | "data" | "questions" | "audit";

/** The steps of setting up. Audit zero has no number: nothing is set up in it. */
export const STEP_NUMBERS = { address: 1, site: 2, data: 3, questions: 4 };
export const STEPS = 4;

/** Where a site is on its way. A feature that adds a step adds its condition here, so every screen names the same one. */
export function nextStep({ confirmedAt, questionsApproved, dataSettled }: Pick<SiteFlow["site"], "confirmedAt" | "questionsApproved" | "dataSettled">): { key: Exclude<PathStep, "audit">; number: number; of: number } | { key: "audit"; number?: undefined; of?: undefined } {
  // Connecting data can be done later: once the questions are approved it is not asked for again.
  const key = !confirmedAt ? "site" : questionsApproved ? "audit" : dataSettled ? "questions" : "data";
  return key === "audit" ? { key } : { key, number: STEP_NUMBERS[key], of: STEPS };
}
