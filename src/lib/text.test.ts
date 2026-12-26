import { describe, expect, it } from "vitest";
import { inFull, numbersIn, sentencesOf } from "./text";

describe("numbers of a text", () => {
  it.each([
    ["1 200,50 zł", ["1200.5"]],
    ["2–15 tys. zł netto", ["2000", "15000"]],
    ["od 5 do 13 tys zł", ["5000", "13000"]],
    ["15 tys. zł", ["15000"]],
    ["2,5 tysiąca", ["2500"]],
    ["40 tysięcy klientów", ["40000"]],
    ["1,5 mln zł", ["1500000"]],
    ["2 000-15 000 zł", ["2000", "15000"]],
    ["od 2 tys. do 15 tys.", ["2000", "15000"]],
    // Only a first number that is smaller shares the word of the second.
    ["od 600 do 1,4 tys. zł", ["600", "1400"]],
    ["500-2 tys. zł", ["500", "2000"]],
    ["od 2 500 do 5 tys. zł", ["2500", "5000"]],
    ["1 400 tys. zł", ["1400000"]],
    ["1 400\u00a0–\u00a02\u202f000 tys. zł", ["1400000", "2000000"]],
    ["między 2 a 15 tys. zł", ["2000", "15000"]],
    ["between 2 and 15 thousand EUR", ["2000", "15000"]],
    ["15k zł", ["15000"]],
    ["2–15k PLN", ["2000", "15000"]],
    ["2k–15k zł", ["2000", "15000"]],
    ["$2k-$15k", ["2000", "15000"]],
    // Not thousands.
    ["ekran 4k, 4K $200, telewizor 2000 zł 4K", ["4", "4", "200", "2000", "4"]],
    ["5 tysiąclecie, 3 tyski", ["5", "3"]],
    ["od 2 do 4 tygodni", ["2", "4"]],
  ])("reads %j", (text, numbers) => expect(numbersIn(text)).toEqual(numbers));
  it("writes amounts out and leaves other words alone", () => {
    expect(inFull("od 2 do 15 tysięcy złotych, 5 złych, złote rączki")).toBe("od 2000 do 15000 zł, 5 złych, złote rączki");
    expect(inFull("cena za m2 - 15 tys. zł")).toBe("cena za m2 - 15000 zł");
  });
  it("does not end a sentence between an amount and its currency", () => {
    expect(sentencesOf("Koszt to 2-15 tys. PLN netto. Zapraszamy.")).toEqual(["Koszt to 2-15 tys. PLN netto.", "Zapraszamy."]);
    expect(sentencesOf("Koszt to 2-15 tys. Zapraszamy.")).toHaveLength(2);
  });
  it("takes a moment on a hostile text", () => {
    const from = performance.now();
    for (const text of ["000 ".repeat(100_000), "1".repeat(400_000), "między 1 ".repeat(40_000), "$1k-".repeat(80_000), "1-".repeat(100_000)]) inFull(text);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});
