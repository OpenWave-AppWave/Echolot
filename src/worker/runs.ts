import { ANSWER_STEPS } from "@/features/answers/server";
import { QUESTION_STEPS } from "@/features/questions/server";
import { RECOGNITION_STEPS } from "@/features/sites/server";
import type { StepRegistry } from "@/platform/runs/steps";
import { testRunsAllowed } from "@/platform/start";
import { TEST_STEPS } from "./test-run";

/** Which steps each kind of run is made of. A feature exports its steps from server.ts and gets its line here. */
export const RUNS: StepRegistry = { recognition: RECOGNITION_STEPS, questions: QUESTION_STEPS, trial: ANSWER_STEPS, ...(testRunsAllowed() && { test: TEST_STEPS }) };
