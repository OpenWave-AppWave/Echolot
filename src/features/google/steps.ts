import type { StepDefinition } from "@/platform/runs/steps";
import { READ_ANALYTICS } from "./analytics";
import { READ_INDEX } from "./inspect";
import { READ_SEARCH } from "./search";

export const GOOGLE_STEPS: StepDefinition[] = [READ_SEARCH, READ_ANALYTICS, READ_INDEX];
