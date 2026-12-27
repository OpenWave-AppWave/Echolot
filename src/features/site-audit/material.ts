import { and, asc, between, count, eq, gte, inArray, isNotNull, isNull, lte, max, ne, notInArray, or, sql } from "drizzle-orm";
import { isOwn, type Own, ownOf } from "@/lib/own-address";
import { db } from "@/platform/db/client";
import { botHit, finding, logDay, page, run, SITE_KINDS, siteProbe, site } from "@/platform/db/schema";
import { type Bot, BOTS, type Got, type Material, type Visits } from "./checks";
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

const LOG_DAYS = 28;
/** How nginx marks a visitor who left before the answer. */
const HUNG_UP = 499;
const REFUSALS = [401, 403, 429];
const addressOf = sql<string>`rtrim(split_part(${botHit.path}, '?', 1), '/')`;
/**
 * The page requests of confirmed bots that this website answered in the 28 days before the run ended, from the logs it had when
 * the run began: what comes later has no finding and waits for the next one. Null: it had none.
 * A refusal counts only on a public page: the home page, one the run opened, or one a bot got. A closed one refuses everybody,
 * and anybody can ask an assistant to open it.
 */
async function answeredOf(siteId: string, runId: string, own: Own, open: string[]) {
  const [of] = await db.select({ from: run.createdAt, until: run.finishedAt }).from(run).where(eq(run.id, runId));
  if (!of) return null;
  // A day that was given again bears the later time, so a line counts as a sign of the logs as well.
  const [[day], [line]] = await Promise.all([
    db.select({ day: logDay.day }).from(logDay).where(and(eq(logDay.siteId, siteId), lte(logDay.receivedAt, of.from))).limit(1),
    db.select({ at: botHit.at }).from(botHit).where(and(eq(botHit.siteId, siteId), lte(botHit.receivedAt, of.from))).limit(1),
  ]);
  if (!day && !line) return null;
  const until = of.until ?? new Date();
  const within = and(eq(botHit.siteId, siteId), eq(botHit.verdict, "verified"), eq(botHit.kind, "page"), isNotNull(botHit.status), ne(botHit.status, HUNG_UP), gte(botHit.at, new Date(until.getTime() - LOG_DAYS * 86_400_000)), lte(botHit.at, until), lte(botHit.receivedAt, of.from));
  const hosts = await db.selectDistinct({ host: botHit.host }).from(botHit).where(within);
  // A line without a host was given to this website by a member.
  const here = and(within, or(isNull(botHit.host), inArray(botHit.host, hosts.flatMap(({ host }) => (host && own.some(({ basePath }) => isOwn(`https://${host}${basePath}/`, own)) ? [host] : [])))))!;
  const got = await db.selectDistinct({ address: addressOf }).from(botHit).where(and(here, or(between(botHit.status, 200, 299), eq(botHit.status, 304))));
  const known = [...open.map((one) => one.replace(/\/+$/, "")), ...got.map(({ address }) => address)];
  return and(here, or(notInArray(botHit.status, REFUSALS), sql`${addressOf} = any(${sql.param(known)}::text[])`))!;
}
const visitsIn = (answered: NonNullable<Awaited<ReturnType<typeof answeredOf>>>): Promise<Visits[]> => {
  const refused = inArray(botHit.status, REFUSALS);
  return db
    .select({
      bot: botHit.bot, requests: count(), refused: sql<number>`count(*) filter (where ${refused})::int`,
      opened: sql<number>`count(*) filter (where ${or(between(botHit.status, 200, 299), eq(botHit.status, 304))})::int`,
      // One refusal alone may be a limit of requests.
      isKeptOut: sql<boolean>`count(*) > 1 and false <> all((array_agg(${refused} order by ${botHit.at} desc, ${botHit.hash}))[1:2])`,
      last: sql<Date>`${max(botHit.at)}`.mapWith(botHit.at),
    })
    .from(botHit).where(answered).groupBy(botHit.bot).orderBy(botHit.bot);
};

/** What one run stored about the website, in the form the checks read. Null when it asked nothing. */
export async function materialOf(siteId: string, runId: string) {
  const [[about], rows, pages, [shut]] = await Promise.all([
    db.select({ host: site.host, platform: site.platform, displayUrl: site.displayUrl, basePath: site.basePath, typedAddress: site.typedAddress }).from(site).where(eq(site.id, siteId)),
    db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), inArray(siteProbe.kind, SITE_KINDS))).orderBy(asc(siteProbe.at)),
    db.select().from(page).where(eq(page.siteId, siteId)).orderBy(asc(page.createdAt), asc(page.address)),
    db.select({ rawId: finding.rawResponseId, tool: finding.tool, measuredAt: finding.measuredAt }).from(finding).where(and(eq(finding.runId, runId), eq(finding.code, "real_bot_access"), isNotNull(finding.rawResponseId))),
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
  const answered = await answeredOf(siteId, runId, ownOf(about), [home, ...routes.filter(({ got }) => got?.status === 200).map(({ address }) => address)]);
  const material: Material = {
    seen: await seenBy(siteId, runId),
    host: about.host,
    platform: about.platform,
    visits: answered && (await visitsIn(answered)),
    visitsRawId: shut?.rawId,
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
  if (shut) proofs.set(shut.rawId!, { tool: shut.tool!, measuredAt: shut.measuredAt!, parameters: {} });
  return { material, proofs, answered, pageIds: new Map(pages.map(({ id, address }) => [address, id])), rows };
}
