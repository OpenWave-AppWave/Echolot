import { describe, expect, it } from "vitest";
import { isSamePrice, onePrice, priceIn } from "./terms";

describe("one price however it is written", () => {
  it.each(["2 000-15 000 zł", "2–15 tys. zł", "od 2 do 15 tys. zł", "od 2 tys. do 15 tys. zł", "między 2 a 15 tys. zł", "2 000,00 – 15 000,00 złotych", "2k–15k PLN"])("%s", (value) => expect(priceIn(value)).toEqual({ amounts: ["2000", "15000"], low: 2000, high: 15000, currency: "PLN", tax: null, per: null }));
  it("keeps its terms", () => {
    expect(priceIn("od 15 tys. zł netto")).toEqual({ amounts: ["15000"], low: 15000, high: null, currency: "PLN", tax: "net", per: null });
    expect(priceIn("około 2 tys. zł")).toBeNull();
  });
  it("said about the same figures is that price, about other figures is not", () => {
    const held = "Naprawa to 2 000-15 000 zł netto";
    expect([onePrice("naprawę za około **2–15 tys. zł netto**", held), onePrice("około 2–16 tys. zł", held), onePrice("około 10 tys. zł", "od 10 tys. zł")]).toEqual([true, false, false]);
  });
  it("is the same without a currency, but not net and gross or by the hour", () => {
    const same = (a: string, b: string) => isSamePrice(priceIn(a)!, priceIn(b)!);
    expect(same("od 2 tys. do 15 tys.", "2 000-15 000 zł")).toBe(true);
    expect([same("200 zł", "200 EUR"), same("200 zł netto", "200 zł brutto"), same("200 zł", "200 zł/h"), same("200 zł", "od 200 zł")]).toEqual([false, false, false, false]);
  });
});
