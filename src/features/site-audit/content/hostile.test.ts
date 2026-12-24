import { expect, it } from "vitest";
import { notOnPage, pagePrices } from "./prices";
import { readingOf } from "./page-reading";
import { contentOf } from "./walk";

const about = { language: "pl", services: ["Naprawa"], city: "Kraków", phones: [], register: [] };
const within = (work: () => unknown) => {
  const begun = performance.now();
  work();
  return performance.now() - begun;
};

// Text a stranger may write to hold the only worker up: long runs of digits and of amounts without a full stop.
it.each([
  ["digits", "1".repeat(290_000)],
  ["amounts", "1 zł ".repeat(58_000)],
  ["grouped digits", "111 ".repeat(70_000)],
  ["digits and a currency", `${"1".repeat(290_000)} zł`],
  ["digits held by hard spaces", "1\u00a0".repeat(140_000)],
  ["stars", "★".repeat(290_000)],
  ["short sentences", "Od 12 zł. ".repeat(29_000)],
  ["one amount a line", "1 zł\n".repeat(58_000)],
])("reads %s in time", (_, text) => {
  expect(within(() => readingOf(`<p>${text}</p>`, about, { description: null, h1: 0 }))).toBeLessThan(8000);
  const prices = pagePrices(contentOf(`<p>${text}</p>`).blocks);
  expect(prices.length).toBeLessThanOrEqual(500);
  expect(within(() => notOnPage(text.repeat(4), prices))).toBeLessThan(8000);
}, 30_000);

it("still says what stands around the opinions", () => {
  expect(readingOf("<p>Klienci dali nam ocenę 4,9/5 w Google. Dzwoń.</p>", about, { description: null, h1: 0 }).reviews).toBe("Klienci dali nam ocenę 4,9/5 w Google");
});
