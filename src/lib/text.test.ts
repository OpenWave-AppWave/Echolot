import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import pl from "../../messages/pl.json";
import { inFull, numbersIn, sentencesOf, tied, tiedAll, wordBeforeDifference } from "./text";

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

describe("no-break spaces of Polish", () => {
  it.each([
    ["Jak i w czym o to pytać", "Jak i\u00a0w\u00a0czym o\u00a0to pytać"],
    ["Z domu, a (u nas) też", "Z\u00a0domu, a\u00a0(u\u00a0nas) też"],
    ["5 USD, {count} zł, # s, 3 km i 2 MB", "5\u00a0USD, {count}\u00a0zł, #\u00a0s, 3\u00a0km i\u00a02\u00a0MB"],
    ["poleca Cię 21 z 47, {hits, number} z {of, number} odpowiedzi", "poleca Cię 21\u00a0z\u00a047, {hits, number}\u00a0z\u00a0{of, number} odpowiedzi"],
    // Only a whole word of one letter, and a unit only after its number.
    ["dla mnie, serwisu i-wifi 5 sekund, ceny w zł", "dla mnie, serwisu i-wifi 5 sekund, ceny w\u00a0zł"],
  ])("ties %s", (text, out) => expect(tied(text)).toBe(out));

  it("ties every message of the tree and leaves each one readable to the formatter", () => {
    const messages = tiedAll(pl);
    expect(tiedAll({ a: { b: "i tak" } })).toEqual({ a: { b: "i\u00a0tak" } });
    const broken: string[] = [];
    const t = createTranslator({ locale: "pl", messages: { ...messages, broken: "{n, select, a\u00a0{x} other {y}}" }, onError: (error) => void (error.code === "INVALID_MESSAGE" && broken.push(error.message)) });
    // A call without any value does not parse the message.
    const read = (tree: object, path: string[]) => Object.entries(tree).forEach(([key, one]) => (typeof one === "string" ? t([...path, key].join(".") as never, { any: 1 } as never) : read(one as object, [...path, key])));
    read({ ...messages, broken: "{n, select, a\u00a0{x} other {y}}" }, []);
    expect(broken).toHaveLength(1);
  });
});

it("finds the word before the first difference of two texts", () => {
  const before = "Przegląd ekspresu w Krakowie";
  expect(before.slice(wordBeforeDifference(before, "Przegląd ekspresu automatycznego w Krakowie"))).toBe("ekspresu w Krakowie");
  // Nothing to leave out: they differ in the first or second word, or have no words.
  for (const [a, b] of [["Old title", "New title"], ["Tani serwis", "Tani przegląd"], ["/oferta/a", "/oferta/b"], ["", "x"]]) expect(wordBeforeDifference(a, b)).toBe(0);
});
