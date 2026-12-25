import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { isMatch, leadsToUs, sameAddress, samePhone } from "@/lib/contacts";
import { isOwn, type Own, ownOf } from "@/lib/own-address";
import { siteAddress } from "@/lib/site-address";
import { db } from "@/platform/db/client";
import { fact, type site } from "@/platform/db/schema";
import { askNow, type Asker, rowsOf } from "@/platform/providers/dataforseo";

// Which listing on Google Maps is the firm's own. A name alone never says so.

const text = z.string().nullish();
/** A listing as the database of listings and the map both give it. */
export const LISTING = z.looseObject({ title: text, cid: text, place_id: text, domain: text, url: text, phone: text, address: text, address_info: z.looseObject({ address: text }).nullish() });
export type Listed = z.infer<typeof LISTING>;
/** What the firm's own listing is known by. */
export type Known = { ids: ReadonlySet<string>; own: Own; phones: string[]; addresses: string[] };

const hostOf = ({ domain, url }: Listed) => siteAddress(domain || url || "")?.host ?? null;
const idsOf = ({ cid, place_id: placeId }: Listed) => [cid, placeId].flatMap((id) => id || []);
const addressOf = (one: Listed) => one.address_info?.address ?? one.address ?? null;
const hasOurPhone = (one: Listed, { phones }: Known) => phones.some((phone) => isMatch(samePhone(phone, one.phone ?? null)));
/** By its identifier, by the firm's website, or by its phone and address together. */
export const isOurListing = (one: Listed, known: Known) =>
  idsOf(one).some((id) => known.ids.has(id)) ||
  (!!one.url && isOwn(one.url, known.own)) ||
  leadsToUs(hostOf(one), known.own) === true ||
  (hasOurPhone(one, known) && known.addresses.some((address) => isMatch(sameAddress(address, addressOf(one)))));
/** Not surely ours and not surely another's: it has our phone, or only names a host of which the firm has a part. */
export const mayBeOurs = (one: Listed, known: Known) => hasOurPhone(one, known) || (leadsToUs(hostOf(one), known.own) === null && !siteAddress(one.url ?? "")?.basePath);

/** Where a listing opens. Null: it has no identifier. */
export const listingUrl = ({ cid, place_id: placeId }: Listed) => (/^\d{1,25}$/.test(cid ?? "") ? `https://www.google.com/maps?cid=${cid}` : placeId ? `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}` : null);

/** What the firm's listing is known by today; the provider is asked once a week. Null: no listing leads to its website, and its phone and address are not both known. */
export async function knownListing(firm: Pick<typeof site.$inferSelect, "id" | "host" | "basePath" | "typedAddress">, asker: Asker): Promise<Known | null> {
  const [answer, facts] = await Promise.all([
    askNow({ endpoint: "listings", params: { filters: ["domain", "=", firm.host.replace(/:\d+$/, "")], limit: 10 }, rhythm: "monthly" }, asker),
    db.select({ type: fact.type, value: fact.value }).from(fact).where(and(eq(fact.siteId, firm.id), isNull(fact.until), inArray(fact.type, ["phone", "address"]))),
  ]);
  const of = (type: string) => facts.filter((one) => one.type === type).map(({ value }) => value);
  const known: Known = { ids: new Set(), own: ownOf(firm), phones: of("phone"), addresses: of("address") };
  const ids = new Set(rowsOf(answer, LISTING).filter((one) => isOurListing(one, known)).flatMap(idsOf));
  return ids.size || (known.phones.length && known.addresses.length) ? { ...known, ids } : null;
}
