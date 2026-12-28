import { expect, it } from "vitest";
import { dayIn } from "./days";

it("a day is that of the zone, also right after another zone was asked and when the clocks change", () => {
  const late = new Date("2026-12-28T23:30:00Z");
  expect([dayIn(late, "Europe/Warsaw"), dayIn(late, "UTC"), dayIn(late, "America/New_York"), dayIn(late, "Europe/Warsaw")]).toEqual(["2026-12-29", "2026-12-28", "2026-12-28", "2026-12-29"]);
  expect(dayIn(new Date("2026-03-29T22:30:00Z"), "Europe/Warsaw")).toBe("2026-03-30");
});
