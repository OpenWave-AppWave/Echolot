import { describe, expect, it } from "vitest";
import { numbersIn } from "./text";

describe("numbers of a text", () => {
  it.each([
    ["1 200,50 zł", ["1200.5"]],
    ["3–10 tys. zł netto", ["3000", "10000"]],
    ["od 5 do 13 tys zł", ["5000", "13000"]],
    ["15 tys. zł", ["15000"]],
    ["2,5 tysiąca", ["2500"]],
    ["40 tysięcy klientów", ["40000"]],
    ["1,5 mln zł", ["1500000"]],
    ["3 000-10 000 zł", ["3000", "10000"]],
    // Not thousands.
    ["5 tysiąclecie, 3 tyski", ["5", "3"]],
    ["od 2 do 4 tygodni", ["2", "4"]],
  ])("reads %j", (text, numbers) => expect(numbersIn(text)).toEqual(numbers));
});
