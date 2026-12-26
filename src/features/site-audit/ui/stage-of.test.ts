import { expect, it } from "vitest";
import { stageAddress, stageOf } from "./stage-of";

it("opens the stage the address names, else the one its check, phrase, card or list belongs to", () => {
  expect(stageOf({ stage: "4", check: "noindex" })).toBe(4);
  expect(["google_missing", "links", "noindex", "card_low", "speed"].map((check) => stageOf({ check }))).toEqual([1, 2, 3, 4, 5]);
  expect(stageOf({ phrase: "naprawa" })).toBe(2);
  expect(stageOf({ card: "https://example.com/" })).toBe(5);
  expect(["index", "candidate", "1", "understanding", "citation", "questions"].map((all) => stageOf({ all }))).toEqual([1, 2, 3, 4, 5, 5]);
});

it("opens nothing for an address that says nothing or says it wrongly", () => {
  for (const search of [{}, { stage: "6" }, { stage: ["1", "2"] }, { check: "toString" }, { all: "toString" }, { figure: "site_score" }]) expect(stageOf(search)).toBeNull();
  expect(stageOf({ stage: "0", check: "noindex" })).toBe(3);
});

it("keeps the stage and the whole list in every address", () => {
  expect(stageAddress("s", 2)({})).toBe("/sites/s?stage=2");
  expect(stageAddress("s", 5, "questions")({ card: "https://example.com/a" })).toBe("/sites/s?stage=5&all=questions&card=https%3A%2F%2Fexample.com%2Fa");
});
