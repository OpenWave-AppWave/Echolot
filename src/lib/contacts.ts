import type { Own } from "./own-address";
import { evened, plain } from "./text";

// Whether two contacts are of one firm.

/** `spelling`: the same thing written otherwise. `unknown`: one of the two does not say enough to compare. */
export type Match = "same" | "spelling" | "differs" | "unknown";

const digits = (phone: string) => phone.replace(/\D/g, "").slice(-9);
export function samePhone(a: string | null, b: string | null): Match {
  if (!a || !b || digits(a).length < 7 || digits(b).length < 7) return "unknown";
  return digits(a) !== digits(b) ? "differs" : evened(a) === evened(b) ? "same" : "spelling";
}

/** What stands before a name in a street and is left out as often as it is written, and initials. */
const TITLES = /^(?:gen|generala|sw|swietego|swietej|ks|ksiedza|bp|biskupa|dr|doktora|prof|profesora|marsz|marszalka|kard|kardynala|plk|pulkownika|kpt|kapitana|mjr|majora|rtm|rotmistrza|por|porucznika|im|imienia|\p{L})$/u;
const streetOf = (said: string) => {
  const words = plain(said).split(" ");
  const names = words.filter((word) => !TITLES.test(word));
  return new Set(names.length ? names : words);
};
/** Street and number out of an address in one line. `first`: the number stands before the street, as in English. */
function partsOf(address: string) {
  for (const part of evened(address).toLowerCase().split(",")) {
    const bare = part.replace(/\b\d{2}-\d{3}\b|\b\d{5}\b/g, " ").replace(/^\s*(?:ul|ulica|al|aleja|aleje|pl|plac|os|osiedle)\b\.?\s*/u, "").trim();
    const [, street, number] = /^(.*\p{L}.*?)\s+(\d+\p{L}?)(?:\s?(?:\/|m\.?|lok\.?)\s?\d+\p{L}?)?$/u.exec(bare) ?? [];
    if (street) return { street: streetOf(street), number, first: false };
    const [, before, after] = /^(\d+\p{L}?)\s+(\p{L}.*)$/u.exec(bare) ?? [];
    if (after) return { street: streetOf(after), number: before, first: true };
  }
  return null;
}
/** Compares street and number only: how a postcode or a flat is written makes no other place. */
export function sameAddress(a: string | null, b: string | null): Match {
  const [one, other] = [a && partsOf(a), b && partsOf(b)];
  // "3 Maja" without a number looks like number 3, so two orders are not compared.
  if (!one || !other || one.first !== other.first) return "unknown";
  // "Andersa" is "gen. Władysława Andersa".
  const isOneStreet = one.street.isSubsetOf(other.street) || other.street.isSubsetOf(one.street);
  return !isOneStreet || one.number !== other.number ? "differs" : evened(a!) === evened(b!) ? "same" : "spelling";
}
export const isMatch = (match: Match) => match === "same" || match === "spelling";

export const isUnder = (host: string | null, { host: ours }: Own[number]) => !!host && (host === ours || host.endsWith(`.${ours}`));
/** A path that only says the language, as in "firma.example/pl", leaves the whole host to the firm. */
const isWholeHost = ({ basePath }: Own[number]) => /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?$/i.test(basePath);
/** Whether a website alone says that something is the firm's; null when the firm has only a part of that host. */
export const leadsToUs = (host: string | null, own: Own): boolean | null => own.some((one) => isWholeHost(one) && isUnder(host, one)) || (own.some((one) => isUnder(host, one)) ? null : false);
