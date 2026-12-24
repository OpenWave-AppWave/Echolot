import { eq } from "drizzle-orm";
import { siteAddress } from "@/lib/site-address";
import type { AdminStep, Result } from "@/platform/auth/access";
import { accountEvent, run, site, websiteTurn } from "@/platform/db/schema";
import { dropRunJobs } from "@/platform/runs/start-run";

/**
 * Removes a site and everything that belongs to it, once its address is typed. A worker busy with it finishes the
 * transaction under way and then finds nothing to store into. Who removed what stays in the history of access.
 */
export async function removeSite({ tx, id: actorId }: AdminStep, id: string, typed: string): Promise<Result> {
  const [found] = await tx.select({ host: site.host, basePath: site.basePath }).from(site).where(eq(site.id, id)).for("update");
  if (!found) return { ok: false, error: "site_gone" };
  const address = siteAddress(typed);
  if (address?.host !== found.host || address.basePath !== found.basePath) return { ok: false, error: "address_differs" };
  const runs = await tx.select({ id: run.id }).from(run).where(eq(run.siteId, id));
  await dropRunJobs(tx, runs.map((one) => one.id));
  await tx.delete(site).where(eq(site.id, id));
  await tx.delete(websiteTurn).where(eq(websiteTurn.host, found.host));
  await tx.insert(accountEvent).values({ type: "site_removed", actorId, detail: found.host + found.basePath });
  return { ok: true };
}
