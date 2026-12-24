import { and, eq } from "drizzle-orm";
import type { PgBoss } from "pg-boss";
import { siteAddress } from "@/lib/site-address";
import type { Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { readWebsite, WebsiteError, type WebsiteErrorCode } from "@/platform/net/read-website";
import { takeTurn } from "@/platform/net/turn";
import { startRun } from "@/platform/runs/start-run";

const PER_HOUR = 20;
const HOUR = 3_600_000;
/** Of an address like these nothing can be read, now or later. Any other trouble is told on the next screen. */
const NOWHERE: WebsiteErrorCode[] = ["host_not_found", "address_not_allowed", "website_address_refused"];
/** A first part of a path that stands for a language or a country: "/pl", "/en-gb". */
const LANGUAGE_PART = /^\/[a-z]{2}(?:-[a-z]{2})?(?=\/|$)/i;

/** Stores a site under the address where it really is, and starts its recognition. One that is known is given back. */
export async function addSite(boss: PgBoss | null, memberId: string, typed: string): Promise<Result<{ siteId: string; known: boolean }>> {
  const asked = siteAddress(typed);
  if (!asked) return { ok: false, error: "address_invalid" };
  const known = await siteWith(asked);
  if (known) return { ok: true, siteId: known, known: true };
  if (!allow(`site-add:${memberId}`, PER_HOUR, HOUR)) return { ok: false, error: "too_many_attempts" };

  const typedUrl = `${/^http:\/\//i.test(typed.trim()) ? "http" : "https"}://${/^(?:https?:\/\/)?www\./i.test(typed.trim()) ? "www." : ""}${asked.host}${asked.basePath || "/"}`;
  let at = new URL(typedUrl);
  try {
    at = new URL((await readWebsite(typedUrl, { turn: takeTurn })).address);
  } catch (error) {
    if (!(error instanceof WebsiteError)) throw error;
    if (NOWHERE.includes(error.code)) return { ok: false, error: error.code };
    // Where the way ended is still the best address there is.
    at = new URL(error.address);
  }
  const found = siteAddress(at.href);
  if (!found) return { ok: false, error: "website_address_refused" };
  // A redirect to a language stays inside it; one to a start page says nothing about where the site begins.
  const basePath = asked.basePath && found.basePath.startsWith(asked.basePath) ? asked.basePath : asked.basePath && found.host === asked.host ? found.basePath : (LANGUAGE_PART.exec(at.pathname)?.[0] ?? "");
  const address = { host: found.host, basePath };
  const typedAddress = asked.host + asked.basePath;
  const [added] = await db
    .insert(site)
    .values({ ...address, displayUrl: `${at.origin}${basePath}${basePath && !at.pathname.startsWith(`${basePath}/`) ? "" : "/"}`, typedAddress: typedAddress === address.host + basePath ? null : typedAddress })
    .onConflictDoNothing()
    .returning({ id: site.id });
  if (!added) return { ok: true, siteId: (await siteWith(address))!, known: true };
  // Without the queue the site is there all the same, and its screen offers to start.
  if (boss) await startRun(boss, { siteId: added.id, kind: "recognition" });
  return { ok: true, siteId: added.id, known: false };
}

async function siteWith({ host, basePath }: { host: string; basePath: string }) {
  const [row] = await db.select({ id: site.id }).from(site).where(and(eq(site.host, host), eq(site.basePath, basePath)));
  return row?.id;
}
