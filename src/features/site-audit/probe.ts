import { isDeepStrictEqual } from "node:util";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { problemOf, visibleText } from "@/lib/html";
import { storable } from "@/lib/storable";
import { siteAddress } from "@/lib/site-address";
import { sitemapOf } from "@/lib/sitemap";
import { wordCount } from "@/lib/text";
import type { Tx } from "@/platform/db/client";
import { page, type ProbeKind, rawResponse, site, siteProbe } from "@/platform/db/schema";
import { type OwnReading, packedAnswer } from "@/platform/net/visit-website";
import { recordSiteChange } from "@/platform/runs/events";
import { directivesIn, type PageFacts, pageFacts } from "./page-facts";

/** What is kept of one request besides the raw answer, so that a screen does not unpack megabytes. */
export type ProbeFacts = { /** The whole address that was asked for. */ asked?: string; page: PageFacts | null; challenge: boolean; headers: Record<string, string>; hops: { address: string; status: number }[]; bytes: number };
/** The headers W2 names, and what tells a challenge from a page. */
const HEADERS = ["link", "vary", "x-robots-tag", "server", "cf-ray", "cf-mitigated", "content-type"];
/** The website answered that it does not let this visitor in. */
export const REFUSALS = [401, 403, 407, 429, 451];

export function factsOf({ answer }: OwnReading, host: string): ProbeFacts {
  if (!answer) return { page: null, challenge: false, headers: {}, hops: [], bytes: 0 };
  const { asked, status, text, address, hops } = answer;
  const headers = Object.fromEntries(HEADERS.flatMap((name) => (answer.headers[name] ? [[name, [answer.headers[name]].flat().join(", ").slice(0, 2000)]] : [])));
  const seen = visibleText(text);
  // A challenge is one whatever its status; a plain refusal says so by its status.
  const challenge = headers["cf-mitigated"] === "challenge" || problemOf(REFUSALS.includes(status) ? 200 : status, seen, wordCount(seen)) === "reader_refused";
  const bytes = Buffer.byteLength(text);
  // An address that leads to another website says nothing about this one.
  const isPage = status === 200 && !challenge && siteAddress(address)?.host === host && /html/i.test(headers["content-type"] ?? "html");
  const facts = isPage ? pageFacts(text, address, bytes) : null;
  const found: ProbeFacts = { asked, page: facts && { ...facts, directives: [...facts.directives, ...directivesIn(headers["x-robots-tag"])] }, challenge, headers, hops, bytes };
  // Text that was cut may end in half a sign, which the database refuses.
  return JSON.parse(JSON.stringify(found), storable) as ProbeFacts;
}
/** What a look reports. Its answer is kept as the proof of a change, and of nothing else: some websites differ at every visit. */
const told = ({ title, description, canonical, amounts, types, modified, dates }: PageFacts) => ({ title, description, canonical, amounts, types, modified, dates });

type Where = { siteId: string; runId: string };
type Probe = { kind: ProbeKind; address: string; agent?: string; pageId?: string | null };
type Packed = Awaited<ReturnType<typeof packedAnswer>> | null;
type Changed = Pick<Parameters<typeof recordSiteChange>[1], "field" | "before" | "after">;

/** Stores one request. A look keeps the answer and what it says only when that is something else than the last time. */
export async function keepProbe(tx: Tx, where: Where, probe: Probe, got: OwnReading, facts: Record<string, unknown>, packed: Packed, isLook = false) {
  if (probe.kind === "file" && probe.address === ROBOTS) return keepRobots(tx, where, probe, got, facts as RobotsFacts, packed, isLook);
  const at = got.answer?.at ?? new Date();
  const now = probe.kind === "page" && !probe.agent && probe.pageId ? (facts as ProbeFacts).page : null;
  const before = now && (await pageBefore(tx, probe.pageId!, at));
  const isSame = isLook && !!before && isDeepStrictEqual(told(before), told(now));
  // Other words alone are no change to report, but the next date is held against them.
  await store(tx, where, probe, got, isSame && before.textHash === now.textHash ? {} : facts, isSame ? null : packed, at);
  if (now && before) await record(tx, where, at, changesOf(before, now), probe.pageId);
}
async function store(tx: Tx, { siteId, runId }: Where, probe: Probe, { answer, error }: OwnReading, facts: Record<string, unknown>, packed: Packed, at: Date) {
  const [raw] = packed ? await tx.insert(rawResponse).values({ siteId, ...packed }).returning({ id: rawResponse.id }) : [];
  await tx.insert(siteProbe).values({ siteId, runId, ...probe, finalAddress: answer?.address ?? null, statusCode: answer?.status ?? null, problem: error?.code ?? null, facts, rawResponseId: raw?.id, at });
}
async function record(tx: Tx, { siteId, runId }: Where, at: Date, changes: Changed[], pageId?: string | null) {
  for (const one of changes) await recordSiteChange(tx, { siteId, pageId, at, ...one, planned: false }, runId);
}

const without = (all: string[], others: string[]) => {
  const known = new Set(others);
  return all.filter((one) => !known.has(one));
};
function changesOf(before: PageFacts, now: PageFacts): Changed[] {
  const found: Changed[] = [];
  for (const field of ["title", "description", "canonical"] as const) if (before[field]?.replace(/\s+/g, " ").replace(/&nbsp;/g, " ") !== now[field]?.replace(/\s+/g, " ")) found.push({ field, before: before[field], after: now[field] });
  for (const [field, was, is] of [["price", before.amounts, now.amounts], ["jsonld", before.types ?? now.types, now.types]] as const) {
    const [gone, came] = [without(was, is), without(is, was)];
    if (gone.length || came.length) found.push({ field, before: gone.join(", ") || null, after: came.join(", ") || null });
  }
  // A new date on the same words is not freshness. One that was added or taken away claims nothing.
  if (found.length || !before.textHash || before.textHash !== now.textHash) return found;
  if (before.modified && now.modified && before.modified !== now.modified) return [{ field: "date", before: before.modified, after: now.modified }];
  if (before.dates?.length && now.dates?.length && !isDeepStrictEqual(before.dates, now.dates)) return [{ field: "date", before: before.dates.join(", "), after: now.dates.join(", ") }];
  return [];
}

/** Of a long file only the first of what changed, and how many more. */
const LINES = 5;
const LINE = 300;
const shown = (all: string[]) => (all.length ? [...all.slice(0, LINES).map((one) => (one.length > LINE ? `${one.slice(0, LINE)}…`.toWellFormed() : one)), ...(all.length > LINES ? [`+${all.length - LINES}`] : [])].join("\n") : null);
/** The website answered: with the file, or that there is none. */
const ANSWERED = [200, 404, 410];
const isThere = ({ answer }: OwnReading, { challenge }: Pick<ProbeFacts, "challenge">) => !!answer && !challenge && ANSWERED.includes(answer.status);
const notAsked = sql`${siteProbe.facts}->>'challenge' is distinct from 'true'`;
/** Two runs may read one file at once: the lock keeps them from recording one change twice. */
const lockSite = (tx: Tx, siteId: string) => tx.select({ id: site.id }).from(site).where(eq(site.id, siteId)).for("no key update");

export const ROBOTS = "/robots.txt";
type RobotsFacts = ProbeFacts & { text?: string };
/** Some websites answer every address with a page, which is no robots.txt. */
const HTML = /^\s*</;
const linesOf = (status: number | null, text: string) => (status === 200 ? text.split(/\r?\n/).map((line) => line.replace(/#.*/, "").trim()).filter(Boolean) : []);

/** robots.txt as it was read last. Null: never yet. */
export async function robotsBefore(tx: Pick<Tx, "select">, siteId: string): Promise<{ status: number; text: string; at: Date } | null> {
  const text = sql<string>`${siteProbe.facts}->>'text'`;
  const [last] = await tx
    .select({ status: siteProbe.statusCode, text, at: siteProbe.at })
    .from(siteProbe)
    .where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "file"), eq(siteProbe.address, ROBOTS), inArray(siteProbe.statusCode, ANSWERED), isNotNull(text), notAsked, sql`(${siteProbe.statusCode} <> 200 or ${text} !~ '^\\s*<')`))
    .orderBy(desc(siteProbe.at))
    .limit(1);
  return last ? { ...last, status: last.status! } : null;
}

async function keepRobots(tx: Tx, where: Where, probe: Probe, got: OwnReading, facts: RobotsFacts, packed: Packed, isLook: boolean) {
  const at = got.answer?.at ?? new Date();
  const text = facts.text ?? "";
  if (!isThere(got, facts) || (got.answer!.status === 200 && HTML.test(text))) return store(tx, where, probe, got, facts, packed, at);
  await lockSite(tx, where.siteId);
  const last = await robotsBefore(tx, where.siteId);
  const [before, now] = [last && last.at < at ? linesOf(last.status, last.text) : null, linesOf(got.answer!.status, text)];
  const isSame = isDeepStrictEqual(before, now);
  await store(tx, where, probe, got, isLook && isSame ? {} : facts, isLook && isSame ? null : packed, at);
  if (!before || isSame) return;
  const [gone, came] = [without(before, now), without(now, before)];
  // The same lines in another order may speak to other bots.
  const first = [...before, null].findIndex((line, i) => line !== now[i]);
  const isMoved = !gone.length && !came.length;
  await record(tx, where, at, [{ field: "robots", before: shown(isMoved ? before.slice(first) : gone), after: shown(isMoved ? now.slice(first) : came) }]);
}

/** One file of a sitemap. The first goes by the name "sitemap", the others by their address. `listed`: the pages it names. */
export type SitemapFile = { address: string; got: OwnReading; facts: ProbeFacts; packed: Packed; listed: string[] };
/** The pages a sitemap file names; an index names files. */
export const listedBy = (status: number | undefined, text: string) => {
  const { index, addresses } = status === 200 ? sitemapOf(text) : { index: true, addresses: [] };
  return index ? [] : addresses;
};
type Listing = { isGone: boolean; partly: boolean; files: Pick<SitemapFile, "address" | "listed">[] };
/** Of a sitemap nobody reads whole, only the files read both times say what came and what went. */
function pagesIn(one: Listing, other: Listing) {
  const isCut = !one.isGone && !other.isGone && (one.partly || other.partly);
  return [...new Set(one.files.filter(({ address }) => !isCut || other.files.some((file) => file.address === address)).flatMap(({ listed }) => listed))].sort();
}

/** Stores the files of a sitemap, and which pages came or went since the last time. A file that did not open takes no page away. */
export async function keepSitemap(tx: Tx, where: Where, files: SitemapFile[], about: { partly: boolean } & Record<string, unknown>, isLook = false) {
  const [main, ...rest] = files;
  const at = main.got.answer?.at ?? new Date();
  const isRead = isThere(main.got, main.facts) && rest.every(({ got, facts }) => got.answer?.status === 200 && !facts.challenge);
  if (isRead) await lockSite(tx, where.siteId);
  const last = isRead ? await sitemapBefore(tx, where.siteId, at) : null;
  const now: Listing = { isGone: main.got.answer?.status !== 200, partly: about.partly, files };
  const [before, after] = last ? [pagesIn(last, now), pagesIn(now, last)] : [[], []];
  const isSame = !!last && isDeepStrictEqual(before, after);
  for (const [i, { address, got, facts, packed }] of files.entries()) await store(tx, where, { kind: "sitemap", address }, got, isLook && isSame ? {} : { ...facts, ...(!i && { about }) }, isLook && (isSame || !isRead) ? null : packed, got.answer?.at ?? at);
  if (last && !isSame) await record(tx, where, at, [{ field: "sitemap", before: shown(without(before, after)), after: shown(without(after, before)) }]);
}

const unpack = promisify(gunzip);
/** The sitemap as it was read last, from the answers that were kept. Null: never, or not every file of it opened. */
async function sitemapBefore(tx: Tx, siteId: string, at: Date): Promise<Listing | null> {
  const ofSitemap = and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "sitemap"));
  const [last] = await tx
    .select({ runId: siteProbe.runId, at: siteProbe.at, status: siteProbe.statusCode, partly: sql<boolean>`coalesce((${siteProbe.facts}->'about'->>'partly')::boolean, true)` })
    .from(siteProbe)
    .where(and(ofSitemap, eq(siteProbe.address, "sitemap"), isNotNull(siteProbe.rawResponseId), inArray(siteProbe.statusCode, ANSWERED), notAsked))
    .orderBy(desc(siteProbe.at))
    .limit(1);
  if (!last || last.at >= at) return null;
  const rows = await tx.select({ address: siteProbe.address, status: siteProbe.statusCode, body: rawResponse.body }).from(siteProbe).leftJoin(rawResponse, eq(rawResponse.id, siteProbe.rawResponseId)).where(and(ofSitemap, eq(siteProbe.runId, last.runId)));
  if (rows.some(({ address, status, body }) => !body || (address !== "sitemap" && status !== 200))) return null;
  const files = await Promise.all(rows.map(async ({ address, status, body }) => ({ address, listed: listedBy(status!, (JSON.parse((await unpack(body!)).toString("utf8")) as { text: string }).text) })));
  return { isGone: last.status !== 200, partly: last.partly, files };
}

/** What the page said the last time it was read. The lock keeps two runs from recording one change twice. */
async function pageBefore(tx: Tx, pageId: string, at: Date): Promise<PageFacts | null> {
  await tx.select({ id: page.id }).from(page).where(eq(page.id, pageId)).for("no key update");
  const [last] = await tx
    .select({ facts: siteProbe.facts, at: siteProbe.at })
    .from(siteProbe)
    .where(and(eq(siteProbe.pageId, pageId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), sql`${siteProbe.facts}->>'page' is not null`))
    .orderBy(desc(siteProbe.at))
    .limit(1);
  // One that was read earlier and is stored later changes nothing.
  return last && last.at < at ? (last.facts as ProbeFacts).page : null;
}
