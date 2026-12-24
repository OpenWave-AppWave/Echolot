import { describe, expect, it } from "vitest";
import { offersOf } from "./offer";

const months = (volume: number, count = 12) => Array.from({ length: count }, (_, i) => ({ year: 2026, month: i + 1, volume }));
const phrase = (text: string, service: string, volume: number | null, cpc: number | null = null) => ({ text, service, cpc, months: volume === null ? [] : months(volume), readAt: new Date() });

describe("[F2.7] the order of the offer", () => {
  it("puts first what is searched and paid for, then what is searched, then what nobody searches", () => {
    const offers = offersOf(["Wynajem", "Serwis", "Przegląd", "Naprawa"], [phrase("wynajem ekspresu", "Wynajem", 0), phrase("serwis ekspresu", "Serwis", 900), phrase("przegląd ekspresu", "Przegląd", 50, 2), phrase("naprawa ekspresu", "Naprawa", 300, 4.5), phrase("naprawa ekspresu kraków", "Naprawa", 90, 9)]);
    expect(offers.map(({ service, state }) => [service, state])).toEqual([["Naprawa", "first"], ["Przegląd", "first"], ["Serwis", "asked"], ["Wynajem", "quiet"]]);
    // One phrase and its own price, never a sum of phrases that the same people type.
    expect(offers[0]).toMatchObject({ phrase: "naprawa ekspresu", median: 300, cpc: 4.5, phrases: 2 });
  });
  it("a service without a count, or with a phrase that has none, is unknown and not unsearched", () => {
    const unread = { ...phrase("montaż", "Montaż", null), readAt: null };
    expect(offersOf(["Montaż", "Dojazd", "Porada"], [unread, phrase("dojazd", "Dojazd", 0), phrase("dojazd kraków", "Dojazd", null)]).map(({ state }) => state)).toEqual(["unknown", "unknown", "unknown"]);
    expect(offersOf(["Porada"], [{ ...phrase("porada", "Porada", 0), months: months(0, 5) }])[0].state).toBe("unknown");
  });
});
