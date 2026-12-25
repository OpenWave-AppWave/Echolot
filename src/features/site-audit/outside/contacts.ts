import { isMatch, isUnder, leadsToUs, type Match, sameAddress, samePhone } from "@/lib/contacts";
import type { Own } from "@/lib/own-address";
import { evened, loose, plain } from "@/lib/text";
import { isSocial } from "./page-kind";
import type { Listing } from "./reads";

export function sameName(said: string | null, names: string[]): Match {
  if (!said || !names.length) return "unknown";
  if (names.some((name) => evened(name) === evened(said))) return "same";
  const bare = loose(said);
  return names.some((name) => loose(name).length > 2 && (bare.includes(loose(name)) || (bare.length > 2 && loose(name).includes(bare)))) ? "spelling" : "differs";
}

export type Us = { own: Own; names: string[]; phones: string[]; addresses: string[]; city: string | null };
const inCity = (city: string | null, text: string | null) => !!city && !!text && plain(text).includes(plain(city));
/** Whether the website of a listing is somebody else's. A profile in place of a website may be anybody's. */
const isOthers = (host: string | null, { own }: Us) => !!host && !isSocial(host) && !own.some((one) => isUnder(host, one));
/**
 * Whether a listing is the firm's own: it leads to its website, or has its phone, or has its very name at its address and no
 * other firm's website. A name alone never says so, and neither does an address: a building has many firms.
 */
export const isOurs = ({ title, host, phone, street, city }: Pick<Listing, "title" | "host" | "phone" | "street" | "city">, us: Us): boolean =>
  leadsToUs(host, us.own) === true ||
  us.phones.some((one) => isMatch(samePhone(one, phone))) ||
  (!isOthers(host, us) &&
    sameName(title, us.names) === "same" &&
    us.addresses.some((one) => isMatch(sameAddress(one, street)) && (inCity(city, one) || inCity(city, us.city))));
export const isSameCity = (one: string | null, other: string | null) => !!one && !!other && plain(one) === plain(other);
/** In the firm's city; one that does not say its city may be there. */
export const isHere = ({ city }: Pick<Listing, "city">, us: Pick<Us, "city">) => !us.city || !city || isSameCity(city, us.city);
/** Of several own listings the one the firm is compared by: that of its city, and then the one people reviewed most. */
export const mainListing = (listings: Listing[], us: Us): Listing | null => listings.filter((one) => isOurs(one, us)).sort((a, b) => Number(isHere(b, us)) - Number(isHere(a, us)) || (b.reviews ?? 0) - (a.reviews ?? 0))[0] ?? null;
