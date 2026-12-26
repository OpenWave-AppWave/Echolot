import { expect, it } from "vitest";
import { mayBeOurs } from "./outcome";

it("[U.7] the word of a person says whether an answer may be ours, and code looks only without one", () => {
  const firm = { names: { names: ["Serwis Kowalski"], context: [], notUs: [] }, own: [{ host: "example.com", basePath: "" }], notUs: [] };
  const may = (text: string, isUs: boolean | null) => mayBeOurs({ text, businesses: [], sources: [{ url: "https://example.com/", host: "example.com", cited: text.includes("Kowalski") }], basket: "buying", isUs }, firm);
  expect([true, false, null].map((isUs) => may("Polecam Serwis Kowalski.", isUs))).toEqual([true, false, true]);
  expect([true, false, null].map((isUs) => may("Polecam Serwis Nowak.", isUs))).toEqual([true, false, false]);
});

it("a page that goes through 309 long answers ten times searches them once, and a changed name is searched for again", () => {
  const names = Array.from({ length: 200 }, (_, i) => `Serwis Kowal${String.fromCharCode(97 + (i % 26), 97 + Math.floor(i / 26))}`);
  const texts = Array.from({ length: 309 }, (_, i) => `Odpowiedź ${i}. ${"Serwis ekspresów w mieście naprawia sprzęt szybko i tanio. ".repeat(110)}`.slice(0, 6000));
  const pass = (all: string[]) => texts.filter((text) => mayBeOurs({ text, businesses: [], sources: [], basket: "buying", isUs: null }, { names: { names: all, context: ["Kraków"], notUs: [] }, own: [], notUs: [] })).length;
  expect(pass(names)).toBe(0);
  const started = performance.now();
  for (let i = 0; i < 9; i++) pass(names);
  // Without sharing this takes several seconds.
  expect(performance.now() - started).toBeLessThan(1000);
  expect(pass(["Serwis ekspresów"])).toBe(309);
});
