import type { StepRegistry } from "@/platform/runs/steps";
import { testRunsAllowed } from "@/platform/start";
import { TEST_STEPS } from "./test-run";

/** Which steps each kind of run is made of. A feature exports its steps from server.ts and gets its line here. */
export const RUNS: StepRegistry = { ...(testRunsAllowed() && { test: TEST_STEPS }) };
