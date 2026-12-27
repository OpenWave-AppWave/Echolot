import { and, desc, eq, exists, inArray } from "drizzle-orm";
import { isOwn, ownOf, pageOf } from "@/lib/own-address";
import { storable } from "@/lib/storable";
import { sitemapOf } from "@/lib/sitemap";
import { db } from "@/platform/db/client";
import { isEnded } from "@/platform/db/ended-run";
import { MEASUREMENTS, page, rawResponse, run, site, siteProbe } from "@/platform/db/schema";
import { type OwnReading, packedAnswer, readSitemap, visit } from "@/platform/net/visit-website";
import { AGENTS } from "./agents";
import { type Bot, BOTS, type Check, checksOf, type Got, type Material, refused, type Route } from "./checks";
import { citationChecks, isRead, understandingChecks } from "./content/checks";
import { whereSaid } from "./content/held";
import { type Content, contentOfRun, type ContentPage } from "./content/material";
import { readingOf } from "./content/page-reading";
import { aboutUs } from "./content/steps";
import { contentOf } from "./content/walk";
import { materialOf } from "./material";
import { indexChecks } from "./outside/checks";
import { outsideOf } from "./outside/material";
import { factsOf, type ProbeFacts } from "./probe";
import { PAGE_BYTES, robotsText, sitemapFacts } from "./steps";

// "Done, check it": one thing of the website is read again and judged as a run judges it, over what the last measuring run
// stored of the rest. Nothing is written to that run, so its score stays what it was. Only the raw answers are kept.

/** `address`: a path of the website or a whole address on it. "/" is the home page wherever it stands. */
export type Look = { kind: "page"; address: string } | { kind: "robots" | "sitemap" } | { kind: "bot"; bots: string[] };
export type Recheck = {
  /** The whole address that was asked for, and what came back. */
  asked: string; status: number | null; at: Date; rawId: string | null;
  /** It answered 200 and did not ask whether we are human. */
  isAnswered: boolean;
  /** Why nothing, or not everything, can be said now: a code of `runs.reasons`. */
  problem: string | null;
  /** Of a page only: `good` says that this page was read and does not have the flaw, whatever the others have. */
  checks: Check<string>[];
  /** Prices in the structured data of the page, held against its text. */
  offers: { name: string | null; state: string; said: string; page: string | null }[];
  /** Wrong statements of assistants that stood on this page, and whether they still do. */
  statements: { said: string; isThere: boolean }[];
  /** When the rest, with which this was compared, was measured. */
  comparedAt: Date;
};

/** The whole answer has to come within a minute: this is for the reading, the rest is for judging. */
const READING_MS = 45_000;
/** Told by the whole website and not by one page. */
const OF_ALL = ["wp_noindex_everywhere", "contact_by_script"];
/** An address that is gone is mended by leading it elsewhere too. */
const OF_ADDRESS = ["page_status", "cited_gone"];
const isFlaw = ({ state }: Check<string>) => state === "wrong" || state === "maybe";
const ROBOTS_CODES = ["robots_unreadable", "robots_blocks_bot", "resources_blocked", "sitemap_unlisted"];
const SITEMAP_CODES = ["sitemap_missing", "sitemap_unlisted", "sitemap_route_missing", "wp_sitemap_noise", "cited_unlisted"];

type Base = { siteId: string; runId: string; about: typeof site.$inferSelect; material: Material; signal: AbortSignal };
type Seen = Pick<Recheck, "checks"> & Partial<Pick<Recheck, "offers" | "statements" | "problem">> & { /** The answer that decides. */ main: Got; readings: OwnReading[]; /** Which of them is the proof. */ proof: OwnReading };

const gotOf = (address: string, { answer, error }: OwnReading, facts: ProbeFacts): Got => ({ address, asked: facts.asked ?? address, final: answer?.address ?? null, status: answer?.status ?? null, problem: error?.code ?? null, challenge: facts.challenge, headers: facts.headers, hops: facts.hops, rawId: null, at: answer?.at ?? new Date() });
const problemIn = (got: Got) => got.problem ?? (refused(got) ? "reader_refused" : got.status === 404 || got.status === 410 ? "page_not_found" : got.status !== 200 ? "page_broken" : null);
const homeOf = ({ routes }: Material) => routes.find(({ kind }) => kind === "home") ?? routes[0];

/** Null: no run has measured this site, or the address is not on it. */
export async function recheck(siteId: string, look: Look): Promise<Recheck | null> {
  const probes = db.select().from(siteProbe).where(and(eq(siteProbe.runId, run.id), eq(siteProbe.kind, "page")));
  const [[about], [last]] = await Promise.all([
    db.select().from(site).where(eq(site.id, siteId)),
    db.select({ id: run.id, at: run.createdAt }).from(run).where(and(eq(run.siteId, siteId), inArray(run.kind, [...MEASUREMENTS]), isEnded(), exists(probes))).orderBy(desc(run.createdAt)).limit(1),
  ]);
  const found = about && last && (await materialOf(siteId, last.id));
  if (!found?.material.routes.length) return null;
  // A look made now is overruled by nothing that was stored before it.
  found.material.seen = null;
  const signal = AbortSignal.timeout(READING_MS);
  const base: Base = { siteId, runId: last.id, about, material: found.material, signal };
  const url = look.kind === "page" ? URL.parse(look.address, about.displayUrl)?.href : homeOf(found.material).url;
  if (!url || !isOwn(url, ownOf(about))) return null;
  const nothing = { asked: url, status: null, at: new Date(), rawId: null, isAnswered: false, checks: [], offers: [], statements: [], comparedAt: last.at };
  let seen: Seen;
  try {
    seen = look.kind === "page" ? await pageAgain(base, look.address, url) : look.kind === "bot" ? await botsAgain(base, look.bots) : await filesAgain(base, look.kind);
  } catch (error) {
    if (signal.aborted) return { ...nothing, problem: "timeout" };
    throw error;
  }
  const { main, readings, proof, checks, offers = [], statements = [], problem } = seen;
  let rawId: string | null = null;
  for (const reading of readings) {
    if (!reading.answer) continue;
    const [raw] = await db.insert(rawResponse).values({ siteId, ...(await packedAnswer(reading.answer)) }).returning({ id: rawResponse.id });
    if (reading === proof) rawId = raw.id;
  }
  // A stranger's page may hold text that the database refuses.
  const said = JSON.parse(JSON.stringify({ checks, offers, statements }), storable) as Pick<Recheck, "checks" | "offers" | "statements">;
  return { ...nothing, ...said, asked: main.asked, status: main.status, at: main.at, rawId, isAnswered: main.status === 200 && !main.challenge, problem: problemIn(main) ?? problem ?? null };
}

async function pageAgain({ siteId, runId, about, material, signal }: Base, address: string, url: string): Promise<Seen> {
  const [outside, content, known] = await Promise.all([outsideOf(siteId, runId), contentOfRun(siteId, runId), db.select({ address: page.address, kind: page.kind }).from(page).where(eq(page.siteId, siteId))]);
  const wanted = pageOf(url);
  // An assistant may cite a page that is not among the studied ones.
  const old = material.routes.find((one) => pageOf(one.url) === wanted) ?? (address === "/" ? homeOf(material) : null);
  const kind = old ? old.kind : (known.find((one) => pageOf(new URL(one.address, about.displayUrl).href) === wanted)?.kind ?? null);
  const at: Pick<Route, "address" | "url" | "kind"> = old ?? { address, url, kind };
  const own = pageOf(at.url);
  const isIt = (other: string) => pageOf(URL.parse(other, about.displayUrl)?.href ?? "") === own;

  const reading = await visit(at.url, { signal }, { userAgent: AGENTS.browser, maxBytes: PAGE_BYTES });
  const facts = factsOf(reading, about.host);
  const got = gotOf(at.address, reading, facts);
  const isMoved = !!got.final && !isIt(got.final) && pageOf(got.final) !== pageOf(old?.got?.final ?? at.url);
  const isPage = !!facts.page && !isMoved;

  const route: Route = { plain: null, js: null, renderedRawId: null, asGptBot: null, asBingbot: null, ...old, ...at, got, facts: facts.page };
  const isIn = old ? material.routes.map((one) => (one === old ? route : one)) : [...material.routes, route];
  const pairs: [Check<string>[], Check<string>[]][] = [[checksOf({ ...material, routes: isIn }), checksOf({ ...material, routes: [route] })]];
  if (outside) {
    const m = { ...outside.outside, seen: null };
    const again = { url: at.url, status: got.status, moved: got.hops.length > 0, isStudied: !!old, rawId: null };
    const judged = (cited: typeof m.cited) => indexChecks({ ...m, cited, visits: [...m.visits.filter((one) => !isIt(one.url)), again] }).filter(({ code }) => code === "cited_gone");
    pairs.push([judged(m.cited), judged(m.cited?.facts ? { ...m.cited, facts: { ...m.cited.facts, isCapped: false, named: m.cited.facts.named.filter((one) => isIt(one.url)) } } : m.cited)]);
  }

  let [offers, statements]: [Recheck["offers"], Recheck["statements"]] = [[], []];
  if (content) {
    const m = { ...content.content, seen: null };
    const html = isPage ? reading.answer!.text : null;
    const read = html === null ? null : readingOf(html, await aboutUs(siteId), { description: facts.page!.description, h1: facts.page!.counts.h1 });
    const before = m.pages.find((one) => isIt(one.url));
    // The card was read by a model from the old text.
    const now: ContentPage = { id: null, kind: (kind ?? "other") as ContentPage["kind"], lighthouse: null, ...before, address: at.address, url: at.url, status: got.status, problem: got.problem, reading: read, rawId: null, card: null, tagManager: facts.page?.tagManager ?? false };
    const [all, alone]: [Content, Content] = [{ ...m, pages: before ? m.pages.map((one) => (one === before ? now : one)) : [...m.pages, now] }, { ...m, pages: [now] }];
    const judged = (some: Content): Check<string>[] => [...understandingChecks(some), ...citationChecks(some)];
    // What code sees of the elements is enough to say that code misses none.
    const hasElements = isRead(now) && read!.elements.every(({ state }) => state === "present");
    pairs.push([judged(all), judged(alone).map((one) => (one.code === "page_elements" && one.state === "unknown" && hasElements ? { ...one, state: "good" } : one))]);
    if (isRead(now)) {
      const { blocks } = contentOf(html!);
      offers = read!.offers.map(({ name, state, said, page: shown }) => ({ name, state, said, page: shown?.said ?? null }));
      statements = (m.answers?.onSite ?? []).filter((one) => isIt(one.page)).map((one) => ({ said: one.known ? `${one.value} / ${one.known}` : one.value, isThere: !!whereSaid(blocks, one) }));
    }
  }

  const checks = pairs.flatMap(([all, alone]) => all.map((one): Check<string> => {
    const mine = alone.find(({ code }) => code === one.code);
    if (OF_ADDRESS.includes(one.code) ? isFlaw(one) && one.routes.some(isIt) : isPage && isFlaw(one) && one.routes.some(isIt)) return mine && isFlaw(mine) ? mine : one;
    if (!isPage && !OF_ADDRESS.includes(one.code)) return { ...one, state: "unknown", details: {} };
    if (OF_ALL.includes(one.code)) return one;
    // Without the others there is nothing to compare with, and then the others say whether it stands out.
    if (!mine) return { ...one, state: isFlaw(one) ? "good" : one.state, details: {} };
    // It is flawed only when it stands alone: the flaw lies elsewhere.
    return isFlaw(mine) ? { ...mine, state: "unknown", details: {} } : mine;
  }));
  const isAway = !!got.final && !isOwn(got.final, ownOf(about));
  return { main: got, readings: [reading], proof: reading, checks: isAway ? [] : checks, offers, statements, problem: isAway ? "website_address_refused" : isMoved ? "page_moved" : null };
}

/** robots.txt, or the sitemap that it names. */
async function filesAgain({ siteId, runId, about, material, signal }: Base, kind: "robots" | "sitemap"): Promise<Seen> {
  const home = homeOf(material);
  const robots = await visit(new URL("/robots.txt", about.displayUrl).href, { signal }, { userAgent: AGENTS.browser, maxBytes: 1024 * 1024 });
  const file = gotOf("/robots.txt", robots, factsOf(robots, about.host));
  const read: Material = { ...material, robots: { ...file, text: robotsText(robots) } };
  if (kind === "robots") return { main: file, readings: [robots], proof: robots, checks: checksOf(read).filter(({ code }) => ROBOTS_CODES.includes(code)) };

  const [files, listed]: [OwnReading[], Set<string | null>] = [[], new Set()];
  const found = await readSitemap(robots, { start: home.got?.final ?? about.displayUrl, host: about.host }, { signal }, async (_, got) => {
    files.push(got);
    const { index, addresses } = got.answer?.status === 200 ? sitemapOf(got.answer.text) : { index: true, addresses: [] };
    if (!index) for (const one of addresses) listed.add(pageOf(one));
  });
  const [main] = files;
  const got = gotOf("sitemap", main, factsOf(main, about.host));
  const routes = material.routes.map(({ address, url, facts }) => ({ address, url, canonical: facts?.canonical ?? null }));
  const outside = (await outsideOf(siteId, runId))?.outside;
  const cited = outside?.cited;
  const canonicalOf = (url: string) => outside!.pages.find(({ address }) => pageOf(address) === pageOf(url))?.facts?.canonical;
  const unlisted = cited?.facts?.unlisted.filter((url) => !listed.has(pageOf(url)) && !listed.has(pageOf(canonicalOf(url) ?? "")));
  const checks = [
    ...checksOf({ ...read, sitemap: { got, ...sitemapFacts(found, routes, about.host) } }),
    ...(cited?.facts ? indexChecks({ ...outside!, seen: null, cited: { ...cited, facts: { ...cited.facts, total: found.addresses.length, partly: found.partly || !found.addresses.length, unlisted: unlisted! } } }) : []),
  ];
  return { main: got, readings: [robots, ...files], proof: main, checks: checks.filter(({ code }) => SITEMAP_CODES.includes(code)) };
}

/** The home page under the names that were turned away. */
async function botsAgain({ about, material, signal }: Base, names: string[]): Promise<Seen> {
  const home = homeOf(material);
  const asked: { bot: Bot; reading: OwnReading; got: Got }[] = [];
  const named = BOTS.filter(({ token }) => names.includes(token));
  for (const { token: bot } of named.length ? named : BOTS.slice(0, 1)) {
    const reading = await visit(home.url, { signal }, { userAgent: AGENTS[bot], maxBytes: PAGE_BYTES });
    asked.push({ bot, reading, got: gotOf(home.address, reading, factsOf(reading, about.host)) });
  }
  const isIn = ({ got }: (typeof asked)[number]) => got.status === 200 && !got.challenge;
  const decides = asked.find((one) => !isIn(one)) ?? asked[0];
  // From the provider's address nobody looked again, so a refusal seen there is settled by the next measurement.
  const isSettled = asked.every(isIn) && material.secondPlace?.seen !== "blocked";
  const checks = checksOf({ ...material, bots: asked, secondPlace: null }).filter(({ code }) => code === "bot_refused").map((one): Check => (one.state === "unknown" && isSettled ? { ...one, state: "good" } : one));
  return { main: decides.got, readings: asked.map(({ reading }) => reading), proof: decides.reading, checks };
}
