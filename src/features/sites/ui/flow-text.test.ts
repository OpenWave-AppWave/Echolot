import { createFormatter, createTranslator } from "next-intl";
import { expect, it } from "vitest";
import en from "../../../../messages/en.json";
import { eventText, flowText, type Words } from "./flow-text";
import { rowAction } from "./row-action";

it("a run where only a part failed does not read as one that failed", () => {
  const t = createTranslator({ locale: "en", messages: en }) as unknown as Parameters<typeof eventText>[1]["t"];
  const said = (code: string) => eventText({ type: "run_finished", code, done: null, total: null, runKind: "point_zero", key: null, platform: null } as Parameters<typeof eventText>[0], { t }).split(":")[0];
  expect(["done", "partial", "failed"].map(said)).toEqual(["Finished", "Finished, not everything succeeded", "Did not succeed"]);
});

it("[F9.3] a sender of logs that went silent is said with its last signal, and leads to its card", () => {
  const t = createTranslator({ locale: "en", messages: en }) as unknown as Words["t"];
  const row = { id: "logs", kind: "source", source: "logs", state: "attention", at: new Date("2026-12-26T05:00:00Z"), code: "logs_silent" } as const;
  const words = { t, format: createFormatter({ locale: "en", timeZone: "UTC" }), now: new Date("2026-12-26T12:00:00Z"), timeZone: "UTC" } as unknown as Words;
  expect(flowText(row, words)).toMatch(/^Bot logs\. Reason: the server or the app has stopped sending, last signal: 5:00\sAM$/);
  const link = rowAction(row, { t, siteId: "site-1", admin: false, estimate: () => null });
  expect(link?.props).toMatchObject({ href: "/sites/site-1/connect?others=open#logs" });
});
