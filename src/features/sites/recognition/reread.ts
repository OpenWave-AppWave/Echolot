import { and, desc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import { isOwn, ownOf, pageOf } from "@/lib/own-address";
import { wordsOf } from "@/lib/text";
import { db } from "@/platform/db/client";
import { answer, answerSource, fact, MEASUREMENTS, page, run, site } from "@/platform/db/schema";
import { askNow, isEmpty } from "@/platform/providers/dataforseo";
import type { StepDefinition } from "@/platform/runs/steps";
import { factKey } from "./claims";
import { readListings } from "./market-reads";
import { proposalsOf, propose } from "./proposal";
import { contentOf, hasScriptedFacts, keepText, keepVisit, packed, readingsOf, readText, siteOf } from "./readings";
import { visit } from "@/platform/net/visit-website";

/** Own pages that the answers name and the register does not know: only their titles are wanted. */
const CITED_PAGES = 30;

/** The facts that hold now, or held at some time. */
const factsAt = (siteId: string, at?: Date) => db.select({ fact, address: page.address }).from(fact).leftJoin(page, eq(page.id, fact.pageId)).where(and(eq(fact.siteId, siteId), at ? and(lte(fact.since, at), or(isNull(fact.until), gt(fact.until, at))) : isNull(fact.until))).orderBy(fact.since, fact.id);

/** The pages of the site that the newest answers rest on, by path: those of the run itself, or of the last one that asked before it. */
async function citedPages(runId: string, home: typeof site.$inferSelect) {
  const [now] = await db.select({ at: run.createdAt }).from(run).where(eq(run.id, runId));
  const [asked] = await db.select({ id: run.id }).from(run).innerJoin(answer, eq(answer.runId, run.id)).where(and(eq(run.siteId, home.id), inArray(run.kind, [...MEASUREMENTS]), lte(run.createdAt, now.at))).orderBy(desc(run.createdAt)).limit(1);
  if (!asked) return [];
  const rows = await db.selectDistinct({ url: answerSource.url }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, asked.id), eq(answerSource.cited, true))).orderBy(answerSource.url);
  const pages = new Map(rows.filter(({ url }) => isOwn(url, ownOf(home))).map(({ url }) => [pageOf(url)!, url]));
  return [...pages.values()].sort();
}

/**
 * Reads again what answers are compared with: the pages the register stands on, the own pages that were cited, and the
 * listing. Without it a price that was changed on the website last week would make a right answer look wrong.
 */
export const REREAD: StepDefinition = {
  key: "reread_site",
  provider: "dataforseo",
  atOnce: 4,
  // One page that does not open says nothing about the others.
  apart: true,
  async units({ siteId, runId }) {
    const home = await siteOf(siteId);
    const known = new Set((await factsAt(siteId)).flatMap(({ fact: { source }, address }) => (source === "site" && address ? [address] : [])));
    const seen = new Set([...known].map((address) => pageOf(new URL(address, home.displayUrl).href)));
    const cited = (await citedPages(runId, home)).filter((url) => !seen.has(pageOf(url)));
    return ["listing", ...[...known].sort().map((address) => `page ${address}`), ...cited.slice(0, CITED_PAGES).map((url) => `cited ${url}`)];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const home = await siteOf(siteId);
    if (unit === "listing") {
      const found = await askNow({ endpoint: "listings", params: { filters: ["domain", "=", home.host], limit: 10 }, rhythm: "monthly" }, { siteId, runStepId, unit, signal });
      return (tx) => propose(tx, { siteId, runId }, "listing", readListings(found));
    }
    const [kind, rest] = [unit.slice(0, unit.indexOf(" ")), unit.slice(unit.indexOf(" ") + 1)];
    if (kind === "cited") {
      const seen = await visit(rest, context);
      const got = await packed(seen, "html");
      // An address that leads to another website says nothing about the titles of this one.
      if (seen.answer && !isOwn(seen.answer.address, ownOf(home))) got.row.title = null;
      return (tx) => keepVisit(tx, context, "html", rest, got);
    }
    const [found] = await db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.address, rest)));
    const url = new URL(rest, home.displayUrl).href;
    const [got, plain] = [await packed(await visit(url, context), "html"), await readText(url, false, home.language, context, unit)];
    const js = !plain.problem && (isEmpty(plain) || (await hasScriptedFacts(found.id))) ? await readText(url, true, home.language, context, `js ${rest}`) : null;
    return async (tx) => {
      await keepVisit(tx, context, "html", rest, got, found.id);
      await keepText(tx, context, "plain", rest, found.id, plain);
      if (js) await keepText(tx, context, "js", rest, found.id, js);
    };
  },
};

type KnownFact = { id: string; type: (typeof fact.$inferSelect)["type"]; subject: string | null; value: string; /** Its sentence was found again in this run, or it is not the website's to say. */ holds: boolean };

/**
 * The register and the listing as they stand in one run, each fact once. `at`: for an old answer, the facts that held then;
 * the listing of that time is not kept.
 */
export async function knownIn({ siteId, runId, at }: { siteId: string; runId: string; at?: Date }): Promise<{ facts: KnownFact[]; listing: { rating: number | null; votes: number | null } | null }> {
  const [rows, readings, { listing }] = await Promise.all([factsAt(siteId, at), readingsOf(runId), proposalsOf(siteId)]);
  const saidOn = new Map((await Promise.all(readings.map(contentOf))).flatMap((one) => (one ? [[one.page.id, wordsOf(one.said)] as const] : [])));
  // A run that did not read the website again: what the register held at its time is all that is known of it.
  const isUnread = at !== undefined && !readings.length;
  const holds = ({ source, pageId, quote }: typeof fact.$inferSelect) => source !== "site" || isUnread || (saidOn.get(pageId!)?.(quote!) ?? false);
  const facts = [...Map.groupBy(rows, (row) => factKey(row.fact)).values()].map((same) => {
    const one = same.find((row) => holds(row.fact)) ?? same[0];
    return { id: one.fact.id, type: one.fact.type, subject: one.fact.subject, value: one.fact.value, holds: holds(one.fact) };
  });
  // Two listings of one website are two places, and an answer does not say which it speaks of.
  const own = !at && listing?.found.length === 1 ? listing.found[0] : null;
  return { facts, listing: own && { rating: own.rating, votes: own.votes } };
}
