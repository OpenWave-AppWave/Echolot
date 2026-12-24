import { describe, expect, it } from "vitest";
import { leads, offersOf } from "./offer";

const months = (volume: number, count = 12) => Array.from({ length: count }, (_, i) => ({ year: 2026, month: i + 1, volume }));
const phrase = (text: string, service: string, volume: number | null, cpc: number | null = null) => ({ text, service, cpc, months: volume === null ? [] : months(volume), readAt: new Date() });

describe("[F2.7] the order of the offer", () => {
  it("follows the demand; the price of a click stands beside it and only settles a tie", () => {
    const offers = offersOf(["Wynajem", "Przegląd", "Dojazd", "Serwis", "Naprawa"], [phrase("wynajem ekspresu", "Wynajem", 0), phrase("dojazd", "Dojazd", 50), phrase("serwis ekspresu", "Serwis", 900), phrase("przegląd ekspresu", "Przegląd", 50, 2), phrase("naprawa ekspresu", "Naprawa", 300, 4.5), phrase("naprawa ekspresu kraków", "Naprawa", 90, 9)]);
    expect(offers.map(({ service, state }) => [service, state])).toEqual([["Serwis", "asked"], ["Naprawa", "asked"], ["Przegląd", "asked"], ["Dojazd", "asked"], ["Wynajem", "quiet"]]);
    expect(offers[0]).toMatchObject({ median: 900, cpc: null });
    // One phrase and its own price, never a sum of phrases that the same people type.
    expect(offers[1]).toMatchObject({ phrase: "naprawa ekspresu", median: 300, cpc: 4.5, phrases: 2 });
  });
  it("what is searched only in winter is seasonal, and never called unsearched", () => {
    const winter = { ...phrase("odśnieżanie dachu", "Odśnieżanie", 0), months: months(0).map((one) => ([1, 2, 3, 12].includes(one.month) ? { ...one, volume: 5400 } : one)) };
    expect(offersOf(["Wynajem", "Odśnieżanie"], [phrase("wynajem", "Wynajem", 0), phrase("odśnieżanie", "Odśnieżanie", 0), winter])).toMatchObject([{ service: "Odśnieżanie", state: "season", phrase: "odśnieżanie dachu", months: 4, of: 12, most: 5400 }, { service: "Wynajem", state: "quiet" }]);
  });
  it("a service without a count, or with a phrase that has none, is unknown and not unsearched", () => {
    const unread = { ...phrase("montaż", "Montaż", null), readAt: null };
    expect(offersOf(["Montaż", "Dojazd", "Porada"], [unread, phrase("dojazd", "Dojazd", 0), phrase("dojazd kraków", "Dojazd", null)]).map(({ state }) => state)).toEqual(["unknown", "unknown", "unknown"]);
    expect(offersOf(["Porada"], [{ ...phrase("porada", "Porada", 0), months: months(0, 5) }])[0].state).toBe("unknown");
  });
  it("says which to put first only where no seasonal service may be searched more", () => {
    const winter = { ...phrase("odśnieżanie", "Odśnieżanie", 0), months: months(0).map((one) => (one.month < 5 ? { ...one, volume: 5400 } : one)) };
    expect(leads(offersOf(["Przegląd", "Dojazd"], [phrase("przegląd", "Przegląd", 50), phrase("dojazd", "Dojazd", 10)]))).toBe(true);
    expect(leads(offersOf(["Przegląd", "Odśnieżanie"], [phrase("przegląd", "Przegląd", 50), winter]))).toBe(false);
  });
});
