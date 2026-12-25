import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import type { ReportFilter } from "@/platform/providers/google";

// A property may be wider than the site: a parent domain, or a prefix above its path. Every report is asked for the site's
// own pages only, so nothing of another host is ever received.

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Expressions for the site's pages: its host with and without "www.", and its path where it has one. */
export function scopeFor(host: string, basePath: string) {
  const name = `(www\\.)?${literal(host.replace(/:\d+$/, "").replace(/^www\./, ""))}`;
  const under = `${literal(basePath.replace(/\/+$/, ""))}([/?#].*)?`;
  const page = new RegExp(`^https?://${name}(:\\d+)?${under}$`);
  const only: ReportFilter[] = [{ field: "hostName", regexp: name }, ...(basePath.replace(/\/+$/, "") ? [{ field: "landingPage", regexp: under }] : [])];
  return {
    /** For Search Console, by the whole address of a page. */
    page: page.source.replaceAll("\\/", "/"),
    /** For Analytics, by host and landing page. */
    only,
    /** A sitemap may lie above the site's path: any one of its host. */
    hostOf: (address: string) => new RegExp(`^${name}$`, "i").test(URL.parse(address)?.hostname ?? ""),
  };
}

export async function scopeOf(siteId: string) {
  const [{ host, basePath }] = await db.select({ host: site.host, basePath: site.basePath }).from(site).where(eq(site.id, siteId));
  return scopeFor(host, basePath);
}
