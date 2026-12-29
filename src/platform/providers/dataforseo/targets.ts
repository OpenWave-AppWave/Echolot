import { isIP } from "node:net";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { answer, answerSource, firm, providerCall, site } from "@/platform/db/schema";
import { StepError } from "@/platform/runs/steps";
import type { Endpoint } from "./endpoints";

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

function hostsIn(value: unknown): string[] {
  if (Array.isArray(value) && value[0] === "domain" && value[1] === "=") return hostsIn(value[2]);
  if (Array.isArray(value)) return value.flatMap(hostsIn);
  if (typeof value === "string") return [URL.parse(value)?.hostname ?? value];
  // Some parts of the provider take websites by number: { "1": "firm.example" }.
  return Object.entries(value ?? {}).flatMap(([name, one]) => ((name === "domain" || /^\d+$/.test(name)) && typeof one === "string" ? hostsIn(one) : []));
}

/**
 * The provider visits or looks up only websites this site has to do with: its own, those of its stored firms, and those
 * that an answer about it named.
 */
export async function checkWebsites(endpoint: Endpoint, params: Record<string, unknown>, siteId: string | null) {
  if (endpoint.ofCrawl) {
    const [mine] = siteId ? await db.select({ id: providerCall.id }).from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "site_crawl"), eq(providerCall.taskId, String(params.id)))) : [];
    if (!mine) throw new StepError("unit", "website_not_ours");
  }
  const hosts = (endpoint.websites ?? []).flatMap((name) => hostsIn(params[name])).map(bare);
  if (!hosts.length) return;
  const known = siteId
    ? [
        ...(await db.select({ host: site.host }).from(site).where(eq(site.id, siteId))),
        ...(await db.select({ host: firm.host, alsoHosts: firm.alsoHosts }).from(firm).where(eq(firm.siteId, siteId))).flatMap(({ host, alsoHosts }) => [...(host ? [host] : []), ...alsoHosts].map((one) => ({ host: one }))),
        ...(await db.selectDistinct({ host: answerSource.host }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.siteId, siteId), inArray(answerSource.host, hosts)))),
      ].map(({ host }) => bare(host))
    : [];
  if (hosts.some((host) => isIP(host) || host.startsWith("[") || !host.includes(".") || !known.includes(host))) throw new StepError("unit", "website_not_ours");
}
