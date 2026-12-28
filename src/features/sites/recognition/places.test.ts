import { expect, it } from "vitest";
import { countryOptions, isCountry, isLanguage, languageOptions } from "./places";

const letters = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

it("lists every country the platform gives a time zone, and nothing else", () => {
  const zones = (code: string) => (new Intl.Locale(`und-${code}`) as Intl.Locale & { getTimeZones(): string[] | undefined }).getTimeZones() ?? [];
  const known = letters.flatMap((a) => letters.map((b) => a + b)).filter((code) => new Intl.Locale(`und-${code}`).region === code && zones(code).length > 0);
  expect(countryOptions("en").map(({ value }) => value).sort()).toEqual(known);
});

it("takes only codes in their usual form", () => {
  expect(["PL", "pl", "POL", "EU", "ZZ", "UK", ""].filter(isCountry)).toEqual(["PL"]);
  expect(["pl", "PL", "pol", "zz", ""].filter(isLanguage)).toEqual(["pl"]);
  expect(languageOptions("en")).toContainEqual({ value: "pl", label: "Polish" });
});
