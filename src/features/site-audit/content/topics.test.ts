import { expect, it } from "vitest";
import { shared, stateOf } from "./topics";

const text = "Projekt ogrodu kosztuje 1500 zł.";
const at = { blocks: [{ kind: "text" as const, text }], text };

it("stores no absence from text that the model did not see whole", () => {
  for (const said of [{ answered: "no", missing: "cena", quote: "" }, { answered: "partly", missing: "cena", quote: text }]) {
    expect(stateOf(said, at, true)).toBe("unsaid");
    expect(stateOf(said, at, false)).toMatchObject({ state: said.answered });
  }
  expect(stateOf({ answered: "yes", missing: "", quote: text }, at, true)).toMatchObject({ state: "yes" });
});

it("gives long pages the room that short ones leave", () => {
  expect(shared([{ text: "a".repeat(10) }, { text: "b".repeat(100) }], 60).map((one) => one.text.length)).toEqual([10, 50]);
  expect(shared([{ text: "a" }, { text: "b" }], 60).map((one) => one.text.length)).toEqual([1, 1]);
});
