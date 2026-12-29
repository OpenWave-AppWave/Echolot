import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { MEASUREMENTS, run, siteProbe } from "@/platform/db/schema";
import type { readBroken, readNaming, readPlaces } from "./reads";

type Rows = { rivals: ReturnType<typeof readPlaces>["places"]; mentions: ReturnType<typeof readNaming>; broken: ReturnType<typeof readBroken> };
type Said = { [Part in keyof Rows]: { rows: Rows[Part]; at: string } | null };
const is = (kind: "links" | "web", address: string) => and(eq(siteProbe.kind, kind), eq(siteProbe.address, address));
/** Readings that places come from. */
const SOURCES = or(is("links", "places"), is("links", "broken"), is("web", "pages"));
/** What a measurement read about links: who links to competitors only, who writes about the firm, and which links lead to an address that did not work. Null: not asked, or refused. */
export async function linkRows(siteId: string, runId: string): Promise<Said> {
  const found = await db.select({ address: siteProbe.address, facts: siteProbe.facts, at: siteProbe.at }).from(siteProbe)
    .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.runId, runId), isNull(siteProbe.problem), SOURCES));
  const said = <Part extends keyof Rows>(address: string, key: string) => {
    const row = found.find((one) => one.address === address);
    return row ? { rows: ((row.facts as Record<string, unknown>)[key] ?? []) as Rows[Part], at: row.at.toISOString() } : null;
  };
  return { rivals: said<"rivals">("places", "places"), mentions: said<"mentions">("pages", "pages"), broken: said<"broken">("broken", "pages") };
}

type Count = { at: Date; count: number; isWhole: boolean; /** The first ones, the strongest websites before the others. */ hosts: string[]; /** The day from which on they were counted. */ since: string | null };
const PARTS = { linking: "clean", gained: "new", lost: "lost" } as const;
export type LinksNow = { [Part in keyof typeof PARTS]: Count | null } & { /** The provider's database of links is not open to this account. */ isClosed: boolean; /** Something the places come from was asked and not read. */ isPartial: boolean; /** The newest first. */ history: Count[] };
/** Websites that link to us, as the measurements stored them. Null: none asked. */
export async function linksNow(siteId: string): Promise<LinksNow | null> {
  const rows = await db.select({ runId: siteProbe.runId, address: siteProbe.address, facts: siteProbe.facts, problem: siteProbe.problem, at: siteProbe.at }).from(siteProbe)
    .innerJoin(run, eq(run.id, siteProbe.runId))
    .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "links"), inArray(siteProbe.address, Object.values(PARTS)), inArray(run.kind, [...MEASUREMENTS]))).orderBy(desc(siteProbe.at));
  if (!rows.length) return null;
  const last = rows.filter(({ runId }) => runId === rows[0].runId);
  const count = (row: (typeof rows)[number] | undefined): Count | null => {
    if (!row || row.problem) return null;
    const facts = row.facts as { domains: number; isWhole: boolean; first: { host: string }[]; since?: string };
    return { at: row.at, count: facts.domains, isWhole: facts.isWhole, hosts: facts.first.map(({ host }) => host), since: facts.since ?? null };
  };
  const failed = await db.$count(siteProbe, and(eq(siteProbe.siteId, siteId), eq(siteProbe.runId, rows[0].runId), isNotNull(siteProbe.problem), SOURCES));
  const of = (part: keyof typeof PARTS) => count(last.find(({ address }) => address === PARTS[part]));
  return {
    linking: of("linking"), gained: of("gained"), lost: of("lost"), isClosed: last.every(({ problem }) => problem === "module_inactive"), isPartial: failed > 0,
    history: rows.flatMap((row) => (row.address === PARTS.linking ? (count(row) ?? []) : [])),
  };
}
