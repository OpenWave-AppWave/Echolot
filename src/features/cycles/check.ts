import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { aboutUs, AGENTS, factsOf, PAGE_BYTES, type Recheck, recheck } from "@/features/site-audit/server";
import { numbersIn } from "@/lib/text";
import { db, withoutQueryValues } from "@/platform/db/client";
import { type ChangeCheck, page, site, siteChange, siteProbe } from "@/platform/db/schema";
import { visit } from "@/platform/net/visit-website";

const DAYS = 7;
const VISIT_MS = 60_000;
/** Two readings closer than this are one: both may fall into the same deployment. */
const APART_MS = 4 * 60_000;
/** What may be wrong with a page after a change: it does not open, asks to stay out of search, says nothing without scripts, or its data for machines is broken or differs from its text. */
const OF_PAGE = ["page_status", "noindex", "page_empty", "redirect_chain", "data_broken", "price_in_data"];
const OF_SITEMAP = ["sitemap_missing", "sitemap_route_missing"];

type Change = { id: string; siteId: string; pageId: string; address: string; field: string | null; before: string | null; after: string | null; checked: ChangeCheck | null };

const isOpen = or(isNull(siteChange.checked), sql`${siteChange.checked}->>'once' = 'true' and ${siteChange.checked}->>'done' is null`);

/**
 * Reads the changed pages again, of one site or of all, and stores what is wrong with each once two readings agree. Two
 * readings are the most: the website decides what it shows. What could not be read waits for the next time. Gives the sites on which something was wrong for the first time: they are read again in some minutes.
 */
export async function checkChanges(siteId?: string): Promise<string[]> {
  const changes = await db
    .select({ id: siteChange.id, siteId: siteChange.siteId, pageId: page.id, address: page.address, field: siteChange.field, before: siteChange.before, after: siteChange.after, checked: siteChange.checked })
    .from(siteChange)
    .innerJoin(page, eq(page.id, siteChange.pageId))
    .where(and(isOpen, sql`(${siteChange.checked} is null or (${siteChange.checked}->>'at')::timestamptz <= ${new Date(Date.now() - APART_MS).toISOString()}::timestamptz)`, sql`${siteChange.field} is distinct from 'date'`, gt(siteChange.at, new Date(Date.now() - DAYS * 86_400_000)), siteId ? eq(siteChange.siteId, siteId) : undefined));
  const again: string[] = [];
  for (const [id, its] of Map.groupBy(changes, (one) => one.siteId))
    try {
      if (await withoutQueryValues(checkSite(id, its))) again.push(id);
    } catch (error) {
      // One site keeps nobody from checking the others.
      console.error(`changes not checked: ${error instanceof Error ? error.name : "error"}`);
    }
  return again;
}

/** The amounts of a change, as the look wrote them. */
const amounts = (said: string | null) => said?.split(", ") ?? [];
/** Nothing came back, which says nothing about the page. */
const isSilent = (seen: Recheck | null): seen is null => !seen || seen.status === null;
const wrongIn = ({ checks }: Recheck, codes: string[], isIt: (routes: string[]) => boolean) => checks.filter(({ code, state, routes }) => state === "wrong" && codes.includes(code) && isIt(routes)).map(({ code }) => code);

/** Whether something was wrong for the first time. */
async function checkSite(siteId: string, changes: Change[]): Promise<boolean> {
  // One look at each serves all changed pages.
  const bots = await recheck(siteId, { kind: "bot", bots: Object.keys(AGENTS) });
  const sitemap = await recheck(siteId, { kind: "sitemap" });
  if (isSilent(bots) || isSilent(sitemap)) return false;
  let isFirst = false;
  for (const [address, its] of Map.groupBy(changes, (one) => one.address)) {
    const seen = await recheck(siteId, { kind: "page", address });
    if (isSilent(seen)) continue;
    const found = wrongIn(seen, OF_PAGE, () => true);
    const codes = [...found, ...(seen.problem && !found.includes("page_status") ? [seen.problem] : []), ...wrongIn(bots, ["bot_refused"], () => true), ...wrongIn(sitemap, OF_SITEMAP, (routes) => !routes.length || routes.includes(address))];
    const hasUnknown = seen.checks.some(({ code, details }) => code === "numbers_unregistered" && !!details.count);
    for (const { id, field, before, after, pageId, checked: last } of its) {
      const isPrice = field === "price";
      // The register does not know the new price. The check itself names only the first such sentences.
      const isNew = isPrice && hasUnknown && (await isUnknownTo(siteId, amounts(after)));
      const stale = isPrice ? await stillSaying(siteId, pageId, amounts(before)) : [];
      const all = [...codes, ...(isNew ? ["numbers_unregistered"] : [])];
      const isGood = !all.length && !stale.length;
      const both = { codes: all.filter((code) => last?.codes.includes(code)), stale: stale.filter((one) => last?.stale.includes(one)) };
      const isAgreed = both.codes.length > 0 || both.stale.length > 0;
      const checked: ChangeCheck = { at: seen.at.toISOString(), ok: isGood, ...(isAgreed ? both : { codes: all, stale }), ...(!isGood && !isAgreed && { once: true, ...(last && { done: true }) }) };
      isFirst ||= !isGood && !last;
      await db.update(siteChange).set({ checked }).where(and(eq(siteChange.id, id), isOpen));
    }
  }
  return isFirst;
}

/** Whether the facts do not have one of these amounts. */
async function isUnknownTo(siteId: string, prices: string[]) {
  const known = new Set((await aboutUs(siteId)).register.filter(({ isKnown }) => isKnown).flatMap(({ value }) => numbersIn(value)));
  return prices.some((one) => numbersIn(one).some((number) => !known.has(number)));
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
