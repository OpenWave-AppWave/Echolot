import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { siteAddress } from "@/lib/site-address";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { DROP_REASONS, place, site } from "@/platform/db/schema";

const optional = (most: number) => z.string().trim().max(most).transform((text) => text || null);
/** What a person says of a place. `state` null: as it was, which is the only way to keep what only our own visit may say. */
export const SAID = z.object({
  state: z.enum(["todo", "sent", "dropped"]).nullable(),
  dropReason: z.enum(DROP_REASONS).nullable(),
  note: optional(2000),
  nextOn: z.union([z.literal("").transform(() => null), z.iso.date()]),
  pageUrl: optional(2048),
  isPaid: z.boolean(),
  /** Null: the message as code writes it. */
  draft: z.string().trim().max(5000).nullable().transform((text) => text || null),
});
export type Said = z.input<typeof SAID>;

export async function savePlace(siteId: string, id: string, by: string, { state, dropReason, pageUrl, ...said }: z.output<typeof SAID>): Promise<Result> {
  return db.transaction(async (tx): Promise<Result> => {
    const [now] = await tx.select().from(place).where(and(eq(place.id, id), eq(place.siteId, siteId))).for("update");
    if (!now) return { ok: false, error: "link_place_gone" };
    const at = pageUrl ? siteAddress(pageUrl) : null;
    // Another website is another place.
    if (pageUrl && (!/^https?:\/\//i.test(pageUrl) || at?.host !== now.host)) return { ok: false, error: "link_page_elsewhere" };
    if (state === "dropped" && !dropReason) return { ok: false, error: "link_reason_missing" };
    const next = state ?? now.state;
    const reason = next === "dropped" ? (state ? dropReason : now.dropReason) : null;
    const isMoved = next !== now.state || reason !== now.dropReason;
    await tx.update(place).set({ ...said, pageUrl, state: next, dropReason: reason, ...(isMoved && { missedAt: null, changedById: by, changedAt: new Date() }) }).where(eq(place.id, id));
    // A task speaks of paid links without a mark, so the result is counted again.
    if (said.isPaid !== now.isPaid || (now.isPaid && isMoved)) await tx.update(site).set({ correctedAt: new Date() }).where(eq(site.id, siteId));
    return { ok: true };
  });
}
