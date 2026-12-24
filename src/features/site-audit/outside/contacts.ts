import { isOwn, type Own } from "@/lib/own-address";
import { evened, loose } from "@/lib/text";
import type { Listing } from "./reads";

/** `spelling`: the same thing written otherwise. `unknown`: one of the two does not say enough to compare. */
export type Match = "same" | "spelling" | "differs" | "unknown";

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-9);
export function samePhone(a: string | null, b: string | null): Match {
  if (!a || !b || digits(a).length < 7 || digits(b).length < 7) return "unknown";
  return digits(a) !== digits(b) ? "differs" : evened(a) === evened(b) ? "same" : "spelling";
}

/** Street and number out of an address in one line. `first`: the number stands before the street, as in English. */
function partsOf(address: string) {
  for (const part of evened(address).toLowerCase().split(",")) {
    const bare = part.replace(/\b\d{2}-\d{3}\b|\b\d{5}\b/g, " ").replace(/^\s*(?:ul|ulica|al|aleja|aleje|pl|plac|os|osiedle)\b\.?\s*/u, "").trim();
    const [, street, number] = /^(.*\p{L}.*?)\s+(\d+\p{L}?)(?:\s?(?:\/|m\.?|lok\.?)\s?\d+\p{L}?)?$/u.exec(bare) ?? [];
    if (street) return { street: loose(street), number, first: false };
    const [, before, after] = /^(\d+\p{L}?)\s+(\p{L}.*)$/u.exec(bare) ?? [];
    if (after) return { street: loose(after), number: before, first: true };
  }
  return null;
}
/** Compares street and number only: how a postcode or a flat is written makes no other place. */
export function sameAddress(a: string | null, b: string | null): Match {
  const [one, other] = [a && partsOf(a), b && partsOf(b)];
  // "3 Maja" without a number looks like number 3, so two orders are not compared.
  if (!one || !other || one.first !== other.first) return "unknown";
  return one.street !== other.street || one.number !== other.number ? "differs" : evened(a!) === evened(b!) ? "same" : "spelling";
}
export function sameName(said: string | null, names: string[]): Match {
  if (!said || !names.length) return "unknown";
  if (names.some((name) => evened(name) === evened(said))) return "same";
  const bare = loose(said);
  return names.some((name) => loose(name).length > 2 && (bare.includes(loose(name)) || (bare.length > 2 && loose(name).includes(bare)))) ? "spelling" : "differs";
}

export type Us = { own: Own; names: string[]; phones: string[]; addresses: string[]; city: string | null };
const inCity = (city: string | null, text: string | null) => !!city && !!text && loose(text).includes(loose(city));
const isMatch = (match: Match) => match === "same" || match === "spelling";
/** Whether a listing is the firm's own: it leads to its website, or has its phone, or stands at its address. A name alone never says so. */
export const isOurs = ({ host, phone, street, city }: Pick<Listing, "host" | "phone" | "street" | "city">, us: Us): boolean =>
  (!!host && isOwn(`https://${host}/`, us.own.map(({ host: ours }) => ({ host: ours, basePath: "" })))) ||
  us.phones.some((one) => isMatch(samePhone(one, phone))) ||
  us.addresses.some((one) => isMatch(sameAddress(one, street)) && (inCity(city, one) || inCity(city, us.city)));
/** In the firm's city; one that does not say its city may be there. */
export const isHere = ({ city }: Pick<Listing, "city">, us: Pick<Us, "city">) => !us.city || !city || loose(city) === loose(us.city);
/** Of several own listings the one the firm is compared by: that of its city, and then the one people reviewed most. */
export const mainListing = (listings: Listing[], us: Us): Listing | null => listings.filter((one) => isOurs(one, us)).sort((a, b) => Number(isHere(b, us)) - Number(isHere(a, us)) || (b.reviews ?? 0) - (a.reviews ?? 0))[0] ?? null;
