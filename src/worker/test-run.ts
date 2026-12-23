import { setTimeout as pause } from "node:timers/promises";
import type { StepDefinition } from "@/platform/runs/steps";

const fake = (key: string, count: number, platform?: string): StepDefinition => ({
  key,
  platform,
  units: () => Array.from({ length: count }, (_, i) => `${i + 1}`),
  run: async (_unit, { parameters, signal }) => {
    await pause(Number(parameters.unitMs ?? 700), undefined, { signal });
  },
});

/** Three steps that only take time, for the tests of everything around a run. Allowed locally only (ALLOW_TEST_RUNS). */
export const TEST_STEPS = [fake("test_read", 3), fake("test_ask", 6, "ChatGPT"), fake("test_count", 2)];
