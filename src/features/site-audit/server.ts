import { judgeContent } from "./content/judge";
import { measuringSteps } from "./content/measure";
import { type Joined, readingContent } from "./content/steps";

export { judgeOutside } from "./outside/judge";
export { outsideSteps } from "./outside/steps";
export { auditSteps, LOOK } from "./steps";
/** Stages 4 and 5: what stands on the pages. `after`: the steps that ask and read the answers. */
export const contentSteps = (after: string[], joined: Joined) => [...readingContent(after, joined), ...measuringSteps, judgeContent];
