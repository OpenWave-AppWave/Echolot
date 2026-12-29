import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { deadLinks, isPlainPaid } from "@/platform/db/places";
import { place } from "@/platform/db/schema";
import type { LinkCode } from "./matters";

// Reasons that come from links of other websites, as the last visits of those pages saw them. Like those of competitors they
// are found again at every scoring, so one leaves as soon as it is not true.

/** `to`: our address that does not work; null when it is about the whole website. `count`: websites it is seen on. */
export type LinkReason = { code: LinkCode; to: string | null; count: number; at: Date };
type Seen = Pick<typeof place.$inferSelect, "isPaid" | "state" | "checked">;

export const placesSeen = (siteId: string): Promise<Seen[]> => db.select({ isPaid: place.isPaid, state: place.state, checked: place.checked }).from(place).where(eq(place.siteId, siteId));

/** `addressOf`: one form of an address, so that two spellings are one task. */
export function linkReasons(places: Seen[], addressOf: (url: string) => string): LinkReason[] {
  const last = (of: Seen[]) => new Date(Math.max(...of.map(({ checked }) => Date.parse(checked!.at))));
  const dead = Map.groupBy(places.flatMap((one) => [...new Set(deadLinks(one).map(addressOf))].map((to) => ({ to, one }))), ({ to }) => to);
  const plain = places.filter(isPlainPaid);
  return [
    ...[...dead].map(([to, of]): LinkReason => ({ code: "linked_dead", to, count: of.length, at: last(of.map(({ one }) => one)) })),
    ...(plain.length ? [{ code: "paid_link_plain" as const, to: null, count: plain.length, at: last(plain) }] : []),
  ];
}
