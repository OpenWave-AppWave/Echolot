import { expect, it } from "vitest";
import { measuredOf } from "./material";

const row = (performance: number) => ({ problem: null, rawResponseId: `raw ${performance}`, at: new Date(), facts: { version: "12", performance, accessibility: performance + 1, lcp: null, tbt: null, cls: null, failed: [] } }) as unknown as Parameters<typeof measuredOf>[0][number];

it("[W2.4] [F1.5] [F7.5] takes the middle of five measurements, not the first, the mean or the best", () => {
  expect(measuredOf([91, 40, 62, 99, 58].map(row))).toMatchObject({ times: 5, performance: 62, accessibility: 63, spread: [40, 99], rawId: "raw 62" });
});
