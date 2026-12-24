import { isIP } from "node:net";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { firm, site } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import type { Endpoint } from "./endpoints";

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

function hostsIn(value: unknown): string[] {
  if (Array.isArray(value) && value[0] === "domain" && value[1] === "=") return hostsIn(value[2]);
  if (Array.isArray(value)) return value.flatMap(hostsIn);
  if (typeof value === "string") return [URL.parse(value)?.hostname ?? value];
  const domain = (value as { domain?: unknown } | null)?.domain;
  return typeof domain === "string" ? [domain] : [];
}

/**
 * The provider visits or looks up only websites this site has to do with: its own and those of its stored firms. The pages
 * cited in answers join them with the feature that stores them.
 */
export async function checkWebsites(endpoint: Endpoint, params: Record<string, unknown>, siteId: string | null) {
  const hosts = (endpoint.websites ?? []).flatMap((name) => hostsIn(params[name])).map(bare);
  if (!hosts.length) return;
  const known = siteId
    ? [
        ...(await db.select({ host: site.host }).from(site).where(eq(site.id, siteId))),
        ...(await db.select({ host: firm.host }).from(firm).where(and(eq(firm.siteId, siteId), isNotNull(firm.host)))),
      ].map(({ host }) => bare(host as string))
    : [];
  if (hosts.some((host) => isIP(host) || !known.includes(host))) throw new StepError("unit", "website_not_ours");
}
