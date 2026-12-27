import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { AGENTS, amountsIn, factsOf, PAGE_BYTES, type Recheck, recheck } from "@/features/site-audit/server";
import { db, withoutQueryValues } from "@/platform/db/client";
import { type ChangeCheck, page, site, siteChange, siteProbe } from "@/platform/db/schema";
import { visit } from "@/platform/net/visit-website";

const DAYS = 7;
const VISIT_MS = 60_000;
/** What may be wrong with a page after a change: it does not open, asks to stay out of search, says nothing without scripts, or its data for machines is broken or differs from its text. */
const OF_PAGE = ["page_status", "noindex", "page_empty", "redirect_chain", "data_broken", "price_in_data"];
const OF_SITEMAP = ["sitemap_missing", "sitemap_route_missing"];

type Change = { id: string; siteId: string; pageId: string; address: string; field: string | null; before: string | null; after: string | null };

/** Reads the changed pages again, of one site or of all, and stores what is wrong with each. What could not be read waits for the next time. */
export async function checkChanges(siteId?: string): Promise<void> {
  const changes = await db
    .select({ id: siteChange.id, siteId: siteChange.siteId, pageId: page.id, address: page.address, field: siteChange.field, before: siteChange.before, after: siteChange.after })
    .from(siteChange)
    .innerJoin(page, eq(page.id, siteChange.pageId))
    .where(and(isNull(siteChange.checked), sql`${siteChange.field} is distinct from 'date'`, gt(siteChange.at, new Date(Date.now() - DAYS * 86_400_000)), siteId ? eq(siteChange.siteId, siteId) : undefined));
  for (const [id, its] of Map.groupBy(changes, (one) => one.siteId))
    try {
      await withoutQueryValues(checkSite(id, its));
    } catch (error) {
      // One site keeps nobody from checking the others.
      console.error(`changes not checked: ${error instanceof Error ? error.name : "error"}`);
    }
}

/** The amounts of a change, as the look wrote them. */
const amounts = (said: string | null) => said?.split(", ") ?? [];
/** Nothing came back, which says nothing about the page. */
const isSilent = (seen: Recheck | null): seen is null => !seen || seen.status === null;
const wrongIn = ({ checks }: Recheck, codes: string[], isIt: (routes: string[]) => boolean) => checks.filter(({ code, state, routes }) => state === "wrong" && codes.includes(code) && isIt(routes)).map(({ code }) => code);

async function checkSite(siteId: string, changes: Change[]) {
  // One look at each serves all changed pages.
  const bots = await recheck(siteId, { kind: "bot", bots: Object.keys(AGENTS) });
  const sitemap = await recheck(siteId, { kind: "sitemap" });
  if (isSilent(bots) || isSilent(sitemap)) return;
  for (const [address, its] of Map.groupBy(changes, (one) => one.address)) {
    const seen = await recheck(siteId, { kind: "page", address });
    if (isSilent(seen)) continue;
    const found = wrongIn(seen, OF_PAGE, () => true);
    const codes = [...found, ...(seen.problem && !found.includes("page_status") ? [seen.problem] : []), ...wrongIn(bots, ["bot_refused"], () => true), ...wrongIn(sitemap, OF_SITEMAP, (routes) => !routes.length || routes.includes(address))];
    const unknown = seen.checks.find(({ code }) => code === "numbers_unregistered")?.details.sentences;
    for (const { id, field, before, after, pageId } of its) {
      const isPrice = field === "price";
      // The register does not know the new price.
      const isNew = isPrice && Array.isArray(unknown) && amounts(after).some((one) => unknown.some((sentence) => amountsIn(sentence).includes(one)));
      const stale = isPrice ? await stillSaying(siteId, pageId, amounts(before)) : [];
      const all = [...codes, ...(isNew ? ["numbers_unregistered"] : [])];
      const checked: ChangeCheck = { at: seen.at.toISOString(), ok: !all.length && !stale.length, codes: all, stale };
      await db.update(siteChange).set({ checked }).where(and(eq(siteChange.id, id), isNull(siteChange.checked)));
    }
  }
}

/** The other studied pages on which an amount that left this page still stands: they said it when they were read last, and say it now. */
async function stillSaying(siteId: string, pageId: string, gone: string[]): Promise<string[]> {
  const read = await db
    .selectDistinctOn([siteProbe.pageId], { pageId: page.id, address: page.address, amounts: sql<string[]>`${siteProbe.facts}->'page'->'amounts'`, displayUrl: site.displayUrl, host: site.host })
    .from(siteProbe).innerJoin(page, eq(page.id, siteProbe.pageId)).innerJoin(site, eq(site.id, siteProbe.siteId))
    .where(and(eq(siteProbe.siteId, siteId), eq(page.studied, true), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), sql`${siteProbe.facts}->>'page' is not null`))
    .orderBy(siteProbe.pageId, desc(siteProbe.at));
  // A price that came back is no old one.
  const here = read.find((one) => one.pageId === pageId)?.amounts ?? [];
  const old = gone.filter((one) => !here.includes(one));
  const found: string[] = [];
  for (const one of read.filter(({ pageId: id, amounts }) => id !== pageId && amounts.some((amount) => old.includes(amount)))) {
    const got = await visit(new URL(one.address, one.displayUrl).href, { signal: AbortSignal.timeout(VISIT_MS) }, { userAgent: AGENTS.browser, maxBytes: PAGE_BYTES });
    if (factsOf(got, one.host).page?.amounts.some((amount) => old.includes(amount))) found.push(one.address);
  }
  return found.sort();
}
