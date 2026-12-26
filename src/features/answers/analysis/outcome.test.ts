import { expect, it } from "vitest";
import { mayBeOurs } from "./outcome";

it("[U.7] the word of a person says whether an answer may be ours, and code looks only without one", () => {
  const firm = { names: { names: ["Serwis Kowalski"], context: [], notUs: [] }, own: [{ host: "example.com", basePath: "" }], notUs: [] };
  const may = (text: string, isUs: boolean | null) => mayBeOurs({ text, businesses: [], sources: [{ url: "https://example.com/", host: "example.com", cited: text.includes("Kowalski") }], basket: "buying", isUs }, firm);
  expect([true, false, null].map((isUs) => may("Polecam Serwis Kowalski.", isUs))).toEqual([true, false, true]);
  expect([true, false, null].map((isUs) => may("Polecam Serwis Nowak.", isUs))).toEqual([true, false, false]);
});
