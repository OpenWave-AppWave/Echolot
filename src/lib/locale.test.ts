import { expect, it } from "vitest";
import { pickLocale } from "./locale";

it.each([
  ["the cookie wins over the browser", "pl", "en", "pl"],
  ["an unknown cookie is ignored", "de", "pl-PL,pl;q=0.9", "pl"],
  ["the highest weight wins", undefined, "en;q=0.5, pl;q=0.8", "pl"],
  ["a refused language is skipped", undefined, "pl;q=0", "en"],
  ["nothing known falls back to English", undefined, "de, fr;q=0.8", "en"],
])("%s", (_name, cookie, accept, expected) => {
  expect(pickLocale(cookie, accept)).toBe(expected);
});
