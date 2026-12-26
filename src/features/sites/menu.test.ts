import { expect, it } from "vitest";
import { leftToConnect } from "./menu";

it("counts the sources a person still has to connect; the logs count by their sender, not by a stored state", () => {
  expect(leftToConnect([], false)).toBe(4);
  expect(leftToConnect(["gsc", "dataforseo"], false)).toBe(3);
  expect(leftToConnect(["gsc", "ga4", "bing"], false)).toBe(1);
  expect(leftToConnect(["gsc", "ga4", "bing"], true)).toBe(0);
});
