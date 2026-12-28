import { isMatch, type Match, sameAddress, samePhone } from "@/lib/contacts";
import { isOwn, type Own } from "@/lib/own-address";
import { evened, loose } from "@/lib/text";
import type { Profile } from "@/platform/db/listing";

export const FIELDS = ["category", "more", "services", "hours", "phone", "address", "link", "description", "photos"] as const;
export type FieldKey = (typeof FIELDS)[number];
/** `area`: neither the listing nor the register gives an address, so the firm goes to its customers. `unknown`: not read. */
export type FieldState = "same" | "different" | "present" | "missing" | "area" | "unknown";
/** What a listing has in a field. `true`: it is there, and what it says was not read. Null: not read. */
export type Value = string[] | number | boolean | null;
export type Field = { key: FieldKey; state: FieldState; value: Value; /** What the register of facts says. */ register: string[]; /** Services of the register that the listing does not name. */ lacks: string[]; leaders: Value[] };
/** What the register and the site say about the firm. */
export type Register = { phones: string[]; addresses: string[]; hours: string[]; services: string[]; own: Own };

const listed = (value: string | null) => (value ? [value] : []);
export function valueOf(key: FieldKey, one: Profile): Value {
  switch (key) {
    case "category": return listed(one.category);
    case "more": return one.more;
    case "services": return one.services;
    case "hours": return one.hasHours;
    case "phone": return listed(one.phone);
    case "address": return listed(one.address);
    case "link": return listed(one.url);
    case "description": return one.hasDescription;
    case "photos": return one.photos;
  }
}
const isThere = (value: Value) => (Array.isArray(value) ? value.length > 0 : !!value);

/** The best of all pairs: two phones of a firm are both its own. */
const against = (said: string[], known: string[], compare: (a: string, b: string) => Match): FieldState => {
  const matches = said.flatMap((one) => known.map((other) => compare(one, other)));
  return matches.some(isMatch) ? "same" : matches.includes("differs") ? "different" : "present";
};
const isNamed = (service: string, listing: string[]) => listing.some((one) => loose(one).includes(loose(service)) || (loose(one).length > 3 && loose(service).includes(loose(one))));

/** The fields of the own listing against the register, and the same fields of the firms that lead. */
export function fieldsOf(own: Profile, register: Register, leaders: Profile[]): Field[] {
  return FIELDS.map((key) => {
    const value = valueOf(key, own);
    const said = Array.isArray(value) ? value : [];
    const known = { phone: register.phones, address: register.addresses, hours: register.hours, services: register.services }[key as string] ?? [];
    const lacks = key === "services" && value !== null ? known.filter((one) => !isNamed(one, said)) : [];
    const state = (): FieldState => {
      if (value === null) return "unknown";
      if (!isThere(value)) return key === "address" && !known.length ? "area" : "missing";
      if (key === "phone") return against(said, known, samePhone);
      if (key === "address") return against(said, known, sameAddress);
      if (key === "link") return isOwn(said[0], register.own) ? "same" : "different";
      if (key === "services" && known.length) return lacks.length ? "different" : "same";
      return "present";
    };
    return { key, state: state(), value, register: known, lacks, leaders: leaders.map((one) => valueOf(key, one)) };
  });
}

export type Reviewed = { rating: number; at: Date; ownerAnswer: string | null; answeredAt: Date | null; goneAt: Date | null };
/** How many of the reviews were answered at a moment. Null: there were none to answer. */
export function answeredAt(reviews: Reviewed[], when: Date) {
  const there = reviews.filter(({ at, goneAt }) => at <= when && (!goneAt || goneAt > when));
  return there.length ? { hits: there.filter((one) => one.ownerAnswer && (!one.answeredAt || one.answeredAt <= when)).length, of: there.length } : null;
}
const newestAt = (reviews: Reviewed[], when: Date) => reviews.reduce<Date | null>((newest, { at, goneAt }) => (at <= when && (!goneAt || goneAt > when) && (!newest || at > newest) ? at : newest), null);
/** Null anywhere: no data. `before`: the reading before the newest one. */
export const figuresOf = (reviews: Reviewed[], now: Date, before: Date | null) => ({
  newest: { now: newestAt(reviews, now), before: before && newestAt(reviews, before) },
  answered: { now: answeredAt(reviews, now), before: before && answeredAt(reviews, before) },
});

/** One quote of a review stands in it word for word, however its signs are written. */
export const isIn = (text: string | null, quote: string) => evened(quote).length > 2 && !!text && evened(text).toLowerCase().includes(evened(quote).toLowerCase());
export { isNamed };
