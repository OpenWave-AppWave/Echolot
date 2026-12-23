import { expect, it } from "vitest";
import { localInstant } from "./local-time";

const warsaw = (date: string, time: string) => localInstant(date, time, "Europe/Warsaw").toISOString();

it("Monday 7:00 stays 7:00 across both clock changes", () => {
  expect(warsaw("2027-03-22", "07:00")).toBe("2027-03-22T06:00:00.000Z");
  expect(warsaw("2027-03-29", "07:00")).toBe("2027-03-29T05:00:00.000Z");
  expect(warsaw("2027-10-25", "07:00")).toBe("2027-10-25T05:00:00.000Z");
  expect(warsaw("2027-11-01", "07:00")).toBe("2027-11-01T06:00:00.000Z");
});

it("on the day of the change: right before and after it", () => {
  expect(warsaw("2027-03-28", "01:30")).toBe("2027-03-28T00:30:00.000Z");
  expect(warsaw("2027-03-28", "03:00")).toBe("2027-03-28T01:00:00.000Z");
});

it("an hour that does not exist moves later, one that comes twice is taken once", () => {
  expect(warsaw("2027-03-28", "02:30")).toBe("2027-03-28T01:30:00.000Z");
  expect(warsaw("2027-10-31", "02:30")).toBe("2027-10-31T00:30:00.000Z");
});

it("zones without a change and west of Greenwich", () => {
  expect(localInstant("2026-12-28", "07:00", "UTC").toISOString()).toBe("2026-12-28T07:00:00.000Z");
  expect(localInstant("2026-12-28", "07:00", "America/New_York").toISOString()).toBe("2026-12-28T12:00:00.000Z");
});
