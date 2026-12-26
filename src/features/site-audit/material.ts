import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { page, SITE_KINDS, siteProbe, siteSource, site } from "@/platform/db/schema";
import { type Bot, BOTS, type Got, type Material } from "./checks";
import type { ProbeFacts } from "./probe";
import type { Rendered } from "./rendering";
import { seenBy } from "./sightings";

type Row = typeof siteProbe.$inferSelect;
export type Proof = { tool: string; measuredAt: Date; parameters: Record<string, unknown> };

const gotOf = ({ address, finalAddress, statusCode, problem, facts, rawResponseId, at }: Row): Got => {
  const { asked = address, challenge = false, headers = {}, hops = [] } = facts as Partial<ProbeFacts>;
  return { address, asked, final: finalAddress, status: statusCode, problem, challenge, headers, hops, rawId: rawResponseId, at };
};
const pageOf = (row: Row | undefined) => (row?.facts as Partial<ProbeFacts> | undefined)?.page ?? null;
const FROM_PROVIDER = ["plain", "js", "plain_text", "js_text", "second_place"];

/** What one run stored about the website, in the form the checks read. Null when it asked nothing. */
export async function materialOf(siteId: string, runId: string) {
  const [[about], rows, pages, [logs]] = await Promise.all([
    db.select({ host: site.host, platform: site.platform, displayUrl: site.displayUrl }).from(site).where(eq(site.id, siteId)),
    db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), inArray(siteProbe.kind, SITE_KINDS))).orderBy(asc(siteProbe.at)),
    db.select().from(page).where(eq(page.siteId, siteId)).orderBy(asc(page.createdAt), asc(page.address)),
    db.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "logs"))),
  ]);
  if (!about || !rows.length) return null;
  const find = (kind: Row["kind"], address: string, agent = "browser") => rows.find((row) => row.kind === kind && row.address === address && row.agent === agent);
  const got = (kind: Row["kind"], address: string) => {
    const row = find(kind, address);
    return row ? gotOf(row) : null;
  };
  const read = pages.filter(({ id }) => rows.some((row) => row.pageId === id)).sort((a, b) => Number(b.kind === "home") - Number(a.kind === "home"));
  const rendered = (kind: "plain" | "js", address: string): Rendered | null => {
    const [row, text] = [find(kind, address), find(`${kind}_text`, address)];
    if (!row) return null;
    const { title = null, canonical = null, words = null, headings = [] } = row.facts as Partial<Rendered>;
    return { status: row.statusCode, problem: row.problem, title, canonical, words, headings, amounts: text && !text.problem ? (text.facts as { amounts: string[] }).amounts : null };
  };
  const as = (agent: Bot, address: string) => {
    const row = find("page", address, agent);
    const facts = pageOf(row);
    return facts && { facts, rawId: row!.rawResponseId };
  };
  const [home, robots, map, second, search] = [read[0]?.address ?? "/", find("file", "/robots.txt"), find("sitemap", "sitemap"), find("second_place", read[0]?.address ?? "/", "GPTBot"), find("search", "copies")];
  const list = (map?.facts as { about?: Omit<NonNullable<Material["sitemap"]>, "got"> } | undefined)?.about ?? { total: 0, listed: [], noise: [], noisy: 0, inner: [], hreflang: false, partly: false };
  const routes = read.map(({ address, kind }) => ({ address, url: new URL(address, about.displayUrl).href, kind, got: got("page", address), facts: pageOf(find("page", address)), plain: rendered("plain", address), js: rendered("js", address), renderedRawId: find("plain", address)?.rawResponseId ?? null, asGptBot: as("GPTBot", address), asBingbot: as("bingbot", address) }));
  const material: Material = {
    seen: await seenBy(siteId, runId),
    host: about.host,
    platform: about.platform,
    logsConnected: logs?.state === "connected",
    routes,
    bots: BOTS.flatMap(({ token }) => {
      const row = find("page", home, token);
      return row ? [{ bot: token, got: gotOf(row) }] : [];
    }),
    secondPlace: second ? { seen: (second.facts as { seen?: "blocked" }).seen ?? "unknown", rawId: second.rawResponseId } : null,
    robots: robots ? { ...gotOf(robots), text: (robots.facts as { text?: string }).text ?? "" } : null,
    sitemap: map ? { got: gotOf(map), ...list } : null,
    missing: got("missing", "missing"),
    http: got("variant", "http"),
    otherHost: got("variant", "other_host"),
    files: rows.filter(({ kind }) => kind === "file").map((row) => ({ path: row.address, got: gotOf(row) })),
    markdown: rows.filter(({ kind }) => kind === "markdown" || kind === "accept").map((row) => ({ address: row.address, got: gotOf(row) })),
    copies: search ? { hosts: (search.facts as { hosts: string[] }).hosts, rawId: search.rawResponseId } : null,
  };
  const proofs = new Map<string, Proof>(rows.flatMap((row) => (row.rawResponseId ? [[row.rawResponseId, { tool: row.kind === "search" ? "google_results" : FROM_PROVIDER.includes(row.kind) ? "page_visit" : "read_website", measuredAt: row.at, parameters: { url: (row.facts as Partial<ProbeFacts>).asked ?? (row.address.startsWith("/") ? new URL(row.address, about.displayUrl).href : about.displayUrl), final: row.finalAddress, status: row.statusCode, hops: (row.facts as Partial<ProbeFacts>).hops ?? [], how: row.kind, agent: row.agent } }] as const] : [])));
  return { material, proofs, pageIds: new Map(pages.map(({ id, address }) => [address, id])), rows };
}
