import { describe, expect, it } from "vitest";
import { isOurs, mainListing, sameName, type Us } from "./contacts";
import type { Listing } from "./reads";

const us: Us = { own: [{ host: "kowalski.example", basePath: "" }], names: ["Serwis Kowalski", "Kowalski"], phones: ["+48 123 456 789"], addresses: ["Długa 5, Kraków"], city: "Kraków" };
const listing = (more: Partial<Listing>): Listing => ({ id: "1", title: "Coś", host: null, phone: null, street: null, city: null, category: null, categoryId: null, more: [], at: null, rating: null, reviews: null, hasDescription: false, hasHours: false, isClaimed: null, ...more });

describe("[W4e] two contacts of one firm", () => {
  it.each([["Serwis Kowalski", "same"], ["SERWIS KOWALSKI - naprawa ekspresów", "spelling"], ["Kawa i Spółka", "differs"], [null, "unknown"]])("the name %s: %s", (said, match) => expect(sameName(said, us.names)).toBe(match));
});

describe("[W4e] which listing is ours", () => {
  it("one with our website or phone, or our very name at our address, and never one with our name only", () => {
    expect(isOurs(listing({ host: "kowalski.example" }), us)).toBe(true);
    expect(isOurs(listing({ phone: "123456789" }), us)).toBe(true);
    expect(isOurs(listing({ title: "Serwis Kowalski", street: "ul. Długa 5", city: "Kraków" }), us)).toBe(true);
    expect(isOurs(listing({ title: "Serwis Kowalski", street: "ul. Długa 5", city: "Warszawa" }), us)).toBe(false);
    expect(isOurs(listing({ title: "Serwis Kowalski", street: "ul. Długa 5", city: "Krakow" }), us)).toBe(true);
    // A neighbour under the same number, and our own listing with an old phone.
    expect(isOurs(listing({ title: "Kowalski Meble", street: "Długa 5", city: "Kraków", host: "meble.example" }), us)).toBe(false);
    expect(isOurs(listing({ title: "Kowalski Meble", street: "Długa 5", city: "Kraków", phone: "999 888 777" }), us)).toBe(false);
    expect(isOurs(listing({ title: "Serwis Kowalski", street: "Długa 5", city: "Kraków", phone: "999 888 777", host: "facebook.com" }), us)).toBe(true);
    // Without a phone to compare, only our exact name at our address is ours.
    expect(isOurs(listing({ title: "Kowalski Meble", street: "Długa 5", city: "Kraków" }), { ...us, phones: [] })).toBe(false);
    expect(isOurs(listing({ host: "kowalski.example" }), { ...us, own: [{ host: "kowalski.example", basePath: "/pl" }] })).toBe(true);
    // On a shared host the host alone says nothing.
    expect(isOurs(listing({ host: "kowalski.example" }), { ...us, own: [{ host: "kowalski.example", basePath: "/serwis" }] })).toBe(false);
    expect(isOurs(listing({ title: "Serwis Kowalski" }), us)).toBe(false);
    expect(isOurs(listing({ host: "niekowalski.example" }), us)).toBe(false);
  });
  it("of two branches the one in the city of the firm", () => {
    const [here, there] = [listing({ id: "a", host: "kowalski.example", city: "Kraków", reviews: 3 }), listing({ id: "b", host: "kowalski.example", city: "Warszawa", reviews: 90 })];
    expect(mainListing([there, here], us)!.id).toBe("a");
    expect(mainListing([listing({})], us)).toBeNull();
  });
});
