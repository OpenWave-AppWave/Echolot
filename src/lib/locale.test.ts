import { expect, it } from "vitest";
import { pickLocale } from "./locale";

it.each([
  ["the member's own setting wins over the cookie", "en", "pl", "pl", "en"],
  ["the cookie wins over the browser", null, "pl", "en", "pl"],
  ["an unknown cookie is ignored", null, "de", "pl-PL,pl;q=0.9", "pl"],
  ["the highest weight wins", null, undefined, "en;q=0.5, pl;q=0.8", "pl"],
  ["a refused language is skipped", null, undefined, "pl;q=0", "en"],
  ["nothing known falls back to English", null, undefined, "de, fr;q=0.8", "en"],
])("%s", (_name, member, cookie, accept, expected) => {
  expect(pickLocale(member, cookie, accept)).toBe(expected);
});
