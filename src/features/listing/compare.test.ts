import { expect, test } from "vitest";
import type { Profile } from "@/platform/db/listing";
import { answeredAt, fieldsOf, figuresOf, type Register } from "./compare";

const profile: Profile = {
  cid: "1", placeId: null, title: "Serwis Kowalski", category: "Naprawa ekspresów", more: [], services: ["Naprawa ekspresów", "Czyszczenie"], hasDescription: true, hasHours: false,
  phone: "+48 123 456 700", address: "Długa 5", url: "https://example.com/", photos: 0, rating: 4.8, votes: 12,
};
const register: Register = { phones: ["123 456 789"], addresses: ["ul. Długa 5, Kraków"], hours: ["pn-pt 8-16"], services: ["Naprawa ekspresów", "Przeglądy"], own: [{ host: "example.com", basePath: "" }] };
const stateOf = (own: Partial<Profile>, known: Partial<Register> = {}) => Object.fromEntries(fieldsOf({ ...profile, ...own }, { ...register, ...known }, []).map(({ key, state }) => [key, state]));

test("[V.1] each field says whether the listing has it and whether it is what the register says", () => {
  expect(stateOf({})).toEqual({ category: "present", more: "missing", services: "different", hours: "missing", phone: "different", address: "same", link: "same", description: "present", photos: "missing" });
  const phone = fieldsOf(profile, register, [{ ...profile, phone: null }]).find(({ key }) => key === "phone")!;
  expect(phone).toMatchObject({ value: ["+48 123 456 700"], register: ["123 456 789"], leaders: [[]] });
  expect(fieldsOf(profile, register, []).find(({ key }) => key === "services")!.lacks).toEqual(["Przeglądy"]);
});

test("[V.1] a firm that goes to its customers lacks no address, and what was not read is not missing", () => {
  expect(stateOf({ address: null }, { addresses: [] }).address).toBe("area");
  expect(stateOf({ address: null }).address).toBe("missing");
  expect(stateOf({ services: null, photos: null, hasHours: null })).toMatchObject({ services: "unknown", photos: "unknown", hours: "unknown" });
  expect(stateOf({ url: "https://inna.example/" }).link).toBe("different");
});

const day = (at: number) => new Date(Date.UTC(2026, 11, at));
const one = (at: number, answered: number | null, gone: number | null = null) => ({ rating: 5, at: day(at), ownerAnswer: answered ? "Dziękujemy" : null, answeredAt: answered ? day(answered) : null, goneAt: gone ? day(gone) : null });

test("[V.2] the figures are those of each reading: an answer or a removal since then changes only the newer one", () => {
  const reviews = [one(1, 12), one(2, null, 14), one(9, null)];
  expect(figuresOf(reviews, day(15), day(8))).toEqual({
    newest: { now: day(9), before: day(2) },
    answered: { now: { hits: 1, of: 2 }, before: { hits: 0, of: 2 } },
  });
  expect(answeredAt([], day(15))).toBeNull();
  expect(figuresOf(reviews, day(15), null).answered.before).toBeNull();
});
