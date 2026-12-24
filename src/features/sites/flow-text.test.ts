import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import messages from "../../../messages/en.json";
import type { FlowEvent } from "@/platform/runs/flow-data";
import { eventMark, eventText, type Words } from "./ui/flow-text";

it("[S.4] a platform that was not asked is told as such, never as finished", () => {
  const t = createTranslator({ locale: "en", messages }) as unknown as Words["t"];
  const event = { type: "step_done", code: null, done: 5, total: 5, key: "ask_gemini", platform: "Gemini", runKind: "trial" } as FlowEvent;
  const skipped = { ...event, code: "place_not_supported", done: 0, total: null };
  expect(eventText(event, { t })).toContain("5 of 5");
  expect(eventMark(event)).toBe("success");
  expect(eventText(skipped, { t })).toBe("Asking Gemini. Not asked: location not supported");
  expect(eventMark(skipped)).toBe("system");
});
