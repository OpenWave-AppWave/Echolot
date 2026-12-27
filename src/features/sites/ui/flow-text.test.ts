import { createTranslator } from "next-intl";
import { expect, it } from "vitest";
import en from "../../../../messages/en.json";
import { eventText } from "./flow-text";

it("a run where only a part failed does not read as one that failed", () => {
  const t = createTranslator({ locale: "en", messages: en }) as unknown as Parameters<typeof eventText>[1]["t"];
  const said = (code: string) => eventText({ type: "run_finished", code, done: null, total: null, runKind: "point_zero", key: null, platform: null } as Parameters<typeof eventText>[0], { t }).split(":")[0];
  expect(["done", "partial", "failed"].map(said)).toEqual(["Finished", "Finished, not everything succeeded", "Did not succeed"]);
});
