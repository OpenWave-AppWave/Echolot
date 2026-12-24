import { describe, expect, it } from "vitest";
import { marksIn, praiseIn } from "./language";

const block = (text: string) => ({ kind: "text" as const, text });

describe("marksIn", () => {
  it("[F7.6] counts dashes, amounts that may break and straight quotation marks", () => {
    expect(marksIn([block("Naprawa — szybko i tanio"), block("Przegląd 150 zł, regeneracja 1 200\u00a0zł"), block('Usługa "pod klucz"')], "pl")!.map(({ kind, count }) => [kind, count])).toEqual([["dash", 1], ["amount", 2], ["quote", 1]]);
  });
  it("[F7.6] says nothing of a text that is set well, nor of ranges and names", () => {
    expect(marksIn([block("Od 1\u00a0200\u00a0zł, pn.–pt. 9–17, cena – bez dopłat, „pod klucz”, ekran 27\""), block("Rok 2026 200 osób")], "pl")).toEqual([]);
  });
  it("[F7.6] does not hold one language to the rules of another", () => expect(marksIn([block('Repair — fast. "Turnkey" for 200 EUR')], "en")).toBeNull());
});

describe("praiseIn", () => {
  it("finds praise that nothing covers, in both languages", () => {
    expect(praiseIn(["Oferujemy kompleksową obsługę.", "Profesjonalny serwis z 312 opiniami."], "pl")).toEqual([{ word: "kompleksową", sentence: "Oferujemy kompleksową obsługę." }]);
    expect(praiseIn(["We are a leading, innovative studio."], "en").map(({ word }) => word)).toEqual(["leading", "innovative"]);
    expect(praiseIn(["Wir sind innovativ."], "de")).toEqual([]);
  });
});
