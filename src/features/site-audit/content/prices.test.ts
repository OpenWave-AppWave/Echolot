import { describe, expect, it } from "vitest";
import { amountsSaid, heldAgainst, notOnPage, numberOf, type Offer, pagePrices, pricesIn, saysMoney } from "./prices";

const offer = (name: string | null, low: number | null, high: number | null = low, more: Partial<Offer> = {}): Offer => ({ name, low, high, currency: "PLN", tax: null, per: null, said: "", ...more });
const page = (...lines: string[]) => pagePrices(lines.map((text) => (text.startsWith("# ") ? { kind: "heading" as const, level: 2, text: text.slice(2) } : { kind: "text" as const, text })));

describe("pricesIn", () => {
  it("reads each price of a sentence with its own words", () => {
    expect(pricesIn("Przegląd 150 zł, naprawa od 200 do 300 zł netto, dojazd od 1 200,50 zł").map(({ low, high, tax }) => [low, high, tax])).toEqual([[150, 150, "net"], [200, 300, "net"], [1200.5, null, "net"]]);
    expect(pricesIn("200–300 zł/h").map(({ low, high, per }) => [low, high, per])).toEqual([[200, 300, "hour"]]);
    expect(pricesIn("from €49 to start, $1,200 a year").map(({ low, currency }) => [low, currency])).toEqual([[49, "EUR"], [1200, "USD"]]);
  });
  it.each(["2 000-15 000 zł", "2–15 tys. zł", "od 2 do 15 tys. zł", "od 2 tys. do 15 tys. PLN", "2 000,00–15 000,00 złotych"])("reads %j as one price", (price) => {
    const text = `Strona kosztuje ${price} netto.`;
    expect(pricesIn(text)).toEqual([{ amounts: ["2000", "15000"], low: 2000, high: 15000, currency: "PLN", tax: "net", per: null }]);
    expect(saysMoney(text)).toBe(true);
    expect([...amountsSaid(text)]).toEqual(["2000", "15000"]);
    expect(notOnPage(text, page("Strona 2 000-15 000 zł"))).toEqual([]);
    expect(notOnPage("Strona 2 000-15 000 zł", page(text))).toEqual([]);
  });
  it("finds none where no money is named", () => expect(pricesIn("Od 2011 roku, 312 opinii, 24 h, tel. 600 100 200")).toEqual([]));
});

describe("heldAgainst", () => {
  it("[R.6] names a price that differs from the one beside the same service", () => {
    expect(heldAgainst(offer("Przegląd ekspresu", 180), page("Przegląd ekspresu kosztuje 150 zł.", "Naprawa kosztuje 180 zł."))).toMatchObject({ state: "differs", page: { low: 150, sentence: "Przegląd ekspresu kosztuje 150 zł." } });
    expect(heldAgainst(offer("Przegląd", 180), page("# Przegląd", "150 zł"))).toMatchObject({ state: "differs" });
  });
  it("[F7.3] agrees with an equal price, a range, and the lower price of a promotion", () => {
    expect(heldAgainst(offer("Przegląd", 150), page("Przegląd: 150 zł")).state).toBe("agree");
    expect(heldAgainst(offer("Naprawa", 200, 300), page("Naprawa 200-300 zł")).state).toBe("agree");
    expect(heldAgainst(offer("Naprawa", 200), page("Naprawa 250 zł teraz 200 zł")).state).toBe("agree");
  });
  it("[C11] does not raise a false alarm for a price that says from", () => {
    expect(heldAgainst(offer("Naprawa", 200, null), page("Naprawa od 200 zł")).state).toBe("agree");
    expect(heldAgainst(offer("Naprawa", 200), page("Naprawa od 200 zł")).state).not.toBe("differs");
    expect(heldAgainst(offer("Naprawa", 300), page("Naprawa od 200 zł")).state).toBe("open");
  });
  it("[R.6] compares amounts of one currency only", () => {
    expect(heldAgainst(offer("Naprawa", 50, 50, { currency: "EUR" }), page("Naprawa 200 zł (50 €)")).state).toBe("agree");
    expect(heldAgainst(offer("Naprawa", 50, 50, { currency: "EUR" }), page("Naprawa 200 zł")).state).toBe("absent");
    expect(heldAgainst(offer("Naprawa", 200, 200, { currency: null }), page("Naprawa 100 zł")).state).toBe("open");
  });
  it("does not count the tax or the hours itself", () => {
    expect(heldAgainst(offer("Naprawa", 246), page("Naprawa 200 zł netto")).state).toBe("open");
    expect(heldAgainst(offer("Naprawa", 90, 90, { per: "hour" }), page("Naprawa 1200 zł/dzień")).state).toBe("open");
  });
  it("leaves to a person a price that no name ties to a service", () => {
    expect(heldAgainst(offer("Regeneracja", 150), page("Darmowa dostawa od 200 zł.")).state).toBe("maybe");
    expect(heldAgainst(offer(null, 150), page("Przegląd 150 zł.")).state).toBe("agree");
  });
});

it("[F7.4] names an amount of a file that its page does not have, once", () => {
  expect(notOnPage("Przegląd 180 zł\nPrzegląd: 180 zł\nNaprawa od 200 zł", page("Przegląd 150 zł", "Naprawa od 200 zł"))).toEqual([{ amount: "180", currency: "PLN", sentence: "Przegląd 180 zł" }]);
});
it("reads a number that stands as text, and none that is two", () => {
  expect([numberOf("1 200,00"), numberOf("150.00"), numberOf(99), numberOf("od 100 do 200"), numberOf("ask us")]).toEqual([1200, 150, 99, null, null]);
});
