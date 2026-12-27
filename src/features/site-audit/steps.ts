import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import { dayIn } from "@/lib/days";
import { localInstant } from "@/lib/local-time";
import { db } from "@/platform/db/client";
import { botHit, finding, page, pageReading, type ProbeKind, rawResponse, run, site, siteProbe } from "@/platform/db/schema";
import { type OwnReading, packedAnswer, readSitemap, visit } from "@/platform/net/visit-website";
import { takeTurn } from "@/platform/net/turn";
import { type Answer, askNow, OF_THE_WEBSITE, pageText, placesOf, readPage, readSerp, readVisit, storedAnswer } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { ABOUT, CONTACT } from "./content/site-checks";
import { AGENTS } from "./agents";
import { BOTS, type Check, checksOf, type Visits, isInner, isNoise, listedIn } from "./checks";
import { AUDIT_CODES, type AuditCode, SETTLED_BY } from "./codes";
import { materialOf, type Proof } from "./material";
import { amountsIn } from "./page-facts";
import { factsOf, keepProbe, keepSitemap, listedBy, type ProbeFacts, ROBOTS, robotsBefore, type SitemapFile } from "./probe";

const MB = 1024 * 1024;
/** Google reads 2 MB of a page; one of 10 MB is no page. */
export const PAGE_BYTES = 10 * MB;
const FILES = [ROBOTS, "/llms.txt", "/llms-full.txt"];
/** Of these the text is needed again: crawlers read no more of robots.txt. */
const ROBOTS_CHARACTERS = 500 * 1024;
const NOISE_SHOWN = 5;

async function siteOf(siteId: string) {
  const [found] = await db.select().from(site).where(eq(site.id, siteId));
  if (!found) throw new StepError("final", "site_gone");
  return found;
}
const probesOf = (runId: string, kind: ProbeKind, address?: string) => db.select().from(siteProbe).where(and(eq(siteProbe.runId, runId), eq(siteProbe.kind, kind), eq(siteProbe.agent, "browser"), address === undefined ? undefined : eq(siteProbe.address, address)));

/** The studied pages, the home page first, and those this run has read already: a choice made meanwhile takes none away. */
async function pagesOf({ siteId, runId }: Pick<StepContext, "siteId" | "runId">) {
  const read = db.select({ id: siteProbe.pageId }).from(siteProbe).where(eq(siteProbe.runId, runId));
  const found = await db.select().from(page).where(and(eq(page.siteId, siteId), or(eq(page.studied, true), inArray(page.id, read)))).orderBy(asc(page.createdAt), asc(page.address));
  if (!found.length) throw new StepError("final", "site_not_read");
  return found.sort((a, b) => Number(b.kind === "home") - Number(a.kind === "home"));
}

/** "firm.example" for "www.firm.example" and the other way round. */
const otherHost = (address: string) => {
  const url = new URL(address);
  url.hostname = url.hostname.startsWith("www.") ? url.hostname.slice(4) : `www.${url.hostname}`;
  return url.href;
};
/** The text of robots.txt as it is stored and judged. */
export const robotsText = ({ answer }: OwnReading) => (answer?.text ?? "").slice(0, ROBOTS_CHARACTERS).replaceAll("\0", "").toWellFormed();
/** What the checks need to know of a sitemap, without its thousands of addresses. */
export function sitemapFacts({ addresses, hreflang, partly }: Pick<Awaited<ReturnType<typeof readSitemap>>, "addresses" | "hreflang" | "partly">, routes: Parameters<typeof listedIn>[1], host: string) {
  const noise = addresses.filter(isNoise);
  return { total: addresses.length, listed: listedIn(addresses, routes), noise: noise.slice(0, NOISE_SHOWN), noisy: noise.length, inner: addresses.filter((one) => isInner(one, host)).slice(0, NOISE_SHOWN), hreflang, partly, about: addresses.some((one) => ABOUT.test(one)), contact: addresses.some((one) => CONTACT.test(one)) };
}
/** Reads the sitemap that robots.txt names, or the usual one. */
async function sitemapFiles(robots: { status: number; text: string }, { start, host }: { start: string; host: string }, context: Pick<StepContext, "signal">) {
  const files: SitemapFile[] = [];
  const found = await readSitemap({ answer: robots } as OwnReading, { start, host }, context, async (address, got) => {
    // The text goes with the packed answer: 20 MB of it need not wait in memory.
    const { answer } = got;
    files.push({ address: files.length ? address : "sitemap", got: answer ? { answer: { ...answer, text: "" } } : got, facts: factsOf(got, host), packed: answer ? await packedAnswer(answer) : null, listed: listedBy(answer?.status, answer?.text ?? "") });
  });
  return { files, found };
}
const markdownOf = (path: string) => (path.endsWith("/") ? `${path.slice(0, -1) || "/index"}.md` : `${path}.md`);
const split = (unit: string) => [unit.slice(0, unit.indexOf(" ")), unit.slice(unit.indexOf(" ") + 1)];

/** Every request of our own, one after another: nothing is paid, and the website is asked once a second. */
const probeSite: StepDefinition = {
  key: "probe_site",
  async units(context) {
    const [pages, { platform }] = [(await pagesOf(context)).map(({ address }) => address), await siteOf(context.siteId)];
    const [home, ...rest] = pages;
    // Next.js decides by the name of the bot where the title goes.
    const named = platform === "nextjs" ? rest.flatMap((address) => [`as:GPTBot ${address}`, `as:bingbot ${address}`]) : [];
    return [`page ${home}`, ...FILES.map((path) => `file ${path}`), ...rest.map((address) => `page ${address}`), ...BOTS.map(({ token }) => `as:${token} ${home}`), ...named, "sitemap", "missing", "http", "other_host", ...pages.flatMap((address) => [`md ${address}`, `accept ${address}`])];
  },
  async run(unit, context) {
    const { siteId, runId } = context;
    const [{ displayUrl, host }, pages] = await Promise.all([siteOf(siteId), pagesOf(context)]);
    const [what, rest] = split(unit.includes(" ") ? unit : `${unit} `);
    const [home] = await probesOf(runId, "page", pages[0].address);
    // A website whose home page does not answer is not asked forty times more.
    const isDead = !!home && home.statusCode === null;
    const at = (path: string) => new URL(path, displayUrl).href;
    const pageId = pages.find(({ address }) => address === rest)?.id ?? null;
    const browser = { userAgent: AGENTS.browser, maxBytes: PAGE_BYTES };
    const one = async (probe: { kind: ProbeKind; address: string; agent?: string; pageId?: string | null }, url: string, how: Parameters<typeof visit>[2] = browser): Promise<StoreUnit> => {
      if (isDead) return async (tx) => void (await tx.insert(siteProbe).values({ siteId, runId, ...probe, problem: "not_tried", facts: factsOf(NOT_TRIED, host), at: new Date() }));
      const got = await visit(url, context, how);
      const text = probe.address === ROBOTS ? { text: robotsText(got) } : {};
      const packed = got.answer && (await packedAnswer(got.answer));
      return (tx) => keepProbe(tx, context, probe, got, { ...factsOf(got, host), ...text }, packed ?? null);
    };
    if (what === "page") return one({ kind: "page", address: rest, pageId }, at(rest));
    if (what.startsWith("as:")) {
      const agent = what.slice(3) as keyof typeof AGENTS;
      return one({ kind: "page", address: rest, agent, pageId }, at(rest), { ...browser, userAgent: AGENTS[agent] });
    }
    if (what === "file") return one({ kind: "file", address: rest }, at(rest), { ...browser, maxBytes: MB });
    if (what === "md") return one({ kind: "markdown", address: rest, pageId }, at(markdownOf(rest)));
    if (what === "accept") return one({ kind: "accept", address: rest, pageId }, at(rest), { ...browser, accept: "text/markdown" });
    if (what === "missing") return one({ kind: "missing", address: "missing" }, at(`/echolot-${runId.slice(0, 8)}`));
    if (what === "http") return one({ kind: "variant", address: "http" }, displayUrl.replace(/^https:/, "http:"));
    if (what === "other_host") return one({ kind: "variant", address: "other_host" }, otherHost(displayUrl));
    if (isDead) return one({ kind: "sitemap", address: "sitemap" }, "");
    // The rest is the sitemap, which robots.txt names.
    const [robots] = await probesOf(runId, "file", ROBOTS);
    const { files, found } = await sitemapFiles({ status: robots.statusCode ?? 0, text: (robots.facts as { text?: string }).text ?? "" }, { start: home.finalAddress ?? displayUrl, host }, context);
    const read = await probesOf(runId, "page");
    const routes = pages.map(({ address }) => ({ address, url: at(address), canonical: (read.find((row) => row.address === address)?.facts as ProbeFacts | undefined)?.page?.canonical ?? null }));
    const about = sitemapFacts(found, routes, host);
    return (tx) => keepSitemap(tx, context, files, about);
  },
};
const NOT_TRIED = { error: null } as unknown as OwnReading;

/** Names under which a copy for tests stands in the index of a search engine. */
const TEST_HOST = /^(?:staging|stage|dev|develop|test|testing|preview|beta|demo|old|new|wp)\d{0,2}[.-]/i;

/** What the provider's reader gets: another place, and the page with and without its scripts. */
const renderPages = (needs: string[]): StepDefinition => ({
  key: "render_pages",
  provider: "dataforseo",
  needs,
  apart: true,
  // One after another: the provider refuses a second visit to a website while the first is under way.
  async units(context) {
    const [pages, { platform }] = [await pagesOf(context), await siteOf(context.siteId)];
    const offer = pages.find(({ kind }) => kind === "pricing" || kind === "offer") ?? pages[0];
    return [...pages.flatMap(({ address }) => [`plain ${address}`, `js ${address}`]), `bot ${pages[0].address}`, `plain_text ${offer.address}`, `js_text ${offer.address}`, ...(platform === "nextjs" || platform === "wordpress" ? ["copies"] : [])];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [{ displayUrl, host, language, country, locationCode }, pages] = await Promise.all([siteOf(siteId), pagesOf(context)]);
    const asker = { siteId, runStepId, unit, signal };
    const [what, address] = split(unit);
    const url = unit === "copies" ? displayUrl : new URL(address, displayUrl).href;
    const pageId = pages.find((one) => one.address === address)?.id ?? null;
    const keep = (kind: ProbeKind, got: Pick<Answer, "callId" | "rawResponseId" | "readAt"> | null, facts: Record<string, unknown>, more: { statusCode?: number | null; problem?: string | null; agent?: string } = {}): StoreUnit => async (tx) => void (await tx.insert(siteProbe).values({ siteId, runId, kind, address: unit === "copies" ? "copies" : address, pageId, facts, rawResponseId: got?.rawResponseId, callId: got?.callId, at: got?.readAt ?? new Date(), ...more }));
    /** What the website did to the reader is a result; a trouble of the provider is not. */
    const orWebsite = async (kind: ProbeKind, work: () => Promise<StoreUnit>, agent?: string) => {
      try {
        return await work();
      } catch (error) {
        if (!(error instanceof StepError) || !OF_THE_WEBSITE.includes(error.code)) throw error;
        return keep(kind, null, {}, { problem: error.code, agent });
      }
    };
    if (unit === "copies") {
      const found = locationCode ?? (country && (await placesOf(country, signal))?.code);
      if (!found || !language) return;
      const answer = await askNow({ endpoint: "google_results", params: { keyword: `site:${host} (inurl:staging OR inurl:dev OR inurl:test OR inurl:preview)`, location_code: found, language_code: language, device: "desktop", depth: 10, load_async_ai_overview: false }, rhythm: "weekly" }, asker);
      const { organic } = readSerp(answer);
      if (organic.state === "unknown") throw new StepError("unit", "not_understood");
      const hosts = organic.state === "present" ? organic.items.map(({ domain }) => domain.toLowerCase()).filter((one) => one.endsWith(`.${host}`) && TEST_HOST.test(one)) : [];
      return keep("search", answer, { hosts: [...new Set(hosts)] });
    }
    const visitAs = async (js: boolean, agent?: string) => {
      await takeTurn(new URL(url).hostname, signal);
      return askNow({ endpoint: "page_visit", params: { url, enable_javascript: js, accept_language: language ?? "en", ...(agent && { custom_user_agent: agent }) }, rhythm: "always_new", repeat: 1 }, asker);
    };
    if (what === "bot")
      return orWebsite("second_place", async () => {
        const answer = await visitAs(false, AGENTS.GPTBot);
        return keep("second_place", answer, { seen: readVisit(answer) }, { statusCode: readPage(answer).status, agent: "GPTBot" });
      }, "GPTBot");
    if (what === "plain" || what === "js")
      return orWebsite(what, async () => {
        const answer = await visitAs(what === "js");
        const { status, problem, ...facts } = readPage(answer);
        return keep(what, answer, facts, { statusCode: status, problem });
      });
    const js = what === "js_text";
    return orWebsite(js ? "js_text" : "plain_text", async () => {
      // This run may have read the same page for the register: the same reading is not paid twice.
      const [read] = await db.select({ callId: pageReading.callId }).from(pageReading).where(and(eq(pageReading.runId, runId), eq(pageReading.address, address), eq(pageReading.how, js ? "js" : "plain"), isNull(pageReading.problem)));
      if (!read?.callId) await takeTurn(new URL(url).hostname, signal);
      const answer = read?.callId ? ((await storedAnswer(read.callId)) as Answer<"page_text">) : await askNow({ endpoint: "page_text", params: { url, enable_javascript: js, markdown_view: true, ...(language && { accept_language: language }) }, rhythm: "always_new", repeat: 1 }, asker);
      const { text, statusCode, problem } = pageText(answer);
      return keep(js ? "js_text" : "plain_text", answer, { amounts: amountsIn(text) }, { statusCode, problem });
    });
  },
});

/** Whether a bot can come in and read: the third of the five things that have to work. */
export const FETCH = 3;
type Judged = { stage: number; checks: Check<string>[]; proofs: Map<string, Proof>; pageIdOf?: (address: string) => string | undefined; /** Which access would answer it. */ openedBy: (code: string) => string; settledBy: (code: string) => string | undefined; /** Notes from which later work takes phrases and places. */ inputs?: string[] };
/** The findings of one stage. A finding without a stored answer is a guess, whatever the check says. */
export function findingsOf({ siteId, runId }: Pick<StepContext, "siteId" | "runId">, { stage, checks, proofs, pageIdOf, openedBy, settledBy, inputs = [] }: Judged) {
  return checks.flatMap(({ code, state, strength, details, routes, rawId }): (typeof finding.$inferInsert)[] => {
    const about = { siteId, runId, stage, code, strength, details: { ...details, routes }, pageId: routes.length === 1 ? (pageIdOf?.(routes[0]) ?? null) : null };
    const proof = rawId && proofs.get(rawId);
    if (state === "access") return [{ ...about, receiver: "report", evidence: "needs_access", missingAccess: openedBy(code) }];
    if (state === "maybe" || (state === "wrong" && !proof)) return [{ ...about, receiver: "task", evidence: "hypothesis", confirmedBy: settledBy(code) ?? "another_measurement" }];
    const isInput = state === "note" && inputs.includes(code) && Object.keys(details).length > 0;
    return (state === "wrong" || isInput) && proof ? [{ ...about, receiver: isInput ? "input" : "task", evidence: "confirmed", ...proof, rawResponseId: rawId }] : [];
  });
}

// shortcut: the newest 10 000 requests of the refused bots, beside the counts of all; more when somebody has to count them again from this copy.
const REQUESTS_KEPT = 10_000;
/** The requests on which "real bots are refused" stands, as a stored answer of its own: the logs go on and are deleted one day. */
async function logReading(siteId: string, answered: SQL, visits: Visits[]) {
  const rows = await db.select({ at: botHit.at, bot: botHit.bot, host: botHit.host, method: botHit.method, path: botHit.path, status: botHit.status, source: botHit.source }).from(botHit).where(and(answered, inArray(botHit.bot, visits.map(({ bot }) => bot)))).orderBy(desc(botHit.at), botHit.hash).limit(REQUESTS_KEPT);
  const body = Buffer.from(JSON.stringify({ visits, rows }));
  return { id: randomUUID(), siteId, body: gzipSync(body), bytes: body.length };
}

/** The findings of stage 3 from what the run stored, in place of those it had. */
export async function judgedAccess(siteId: string, runId: string) {
  const found = await materialOf(siteId, runId);
  if (!found) throw new StepError("final", "site_not_read");
  const { material, proofs, answered, pageIds } = found;
  const checks = checksOf(material);
  const shut = checks.find(({ code, state }) => code === "real_bot_access" && state === "wrong");
  const visits = shut ? material.visits!.filter(({ bot }) => (shut.details.bots as string[]).includes(bot)) : [];
  const reading = shut && (await logReading(siteId, answered!, visits));
  if (shut && reading) {
    shut.rawId = reading.id;
    proofs.set(reading.id, { tool: "server_logs", measuredAt: new Date(Math.max(...visits.map(({ last }) => last.getTime()))), parameters: {} });
  }
  const rows = findingsOf({ siteId, runId }, { stage: FETCH, checks, proofs, pageIdOf: (address) => pageIds.get(address), openedBy: (code) => (code === "cloudflare_training" ? "cloudflare" : "logs"), settledBy: (code) => SETTLED_BY[code as AuditCode] });
  return async (tx: Pick<typeof db, "delete" | "insert">) => {
    await tx.delete(finding).where(and(eq(finding.runId, runId), inArray(finding.code, [...AUDIT_CODES])));
    if (reading) await tx.insert(rawResponse).values(reading);
    if (rows.length) await tx.insert(finding).values(rows);
  };
}

const judgeAccess: StepDefinition = {
  key: "judge_access",
  needs: ["probe_site", "render_pages"],
  units: () => ["stage"],
  run: (_, { siteId, runId }) => judgedAccess(siteId, runId),
};

/** The free look, once a day and when somebody comes in: the pages, and once a day robots.txt and the sitemap, compared with the last time. */
export const LOOK: StepDefinition = {
  key: "look_site",
  async units(context) {
    const { siteId, runId } = context;
    const [pages, { timeZone }, [{ at }]] = await Promise.all([pagesOf(context), siteOf(siteId), db.select({ at: run.createdAt }).from(run).where(eq(run.id, runId))]);
    // Counted until the run began, so that a restart gives the same units.
    const isRead = async (kind: ProbeKind, address: string) => (await db.$count(siteProbe, and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, kind), eq(siteProbe.address, address), gte(siteProbe.at, localInstant(dayIn(at, timeZone), "00:00", timeZone)), lt(siteProbe.at, at)))) > 0;
    return [...pages.map(({ address }) => `page ${address}`), ...((await isRead("file", ROBOTS)) ? [] : ["robots"]), ...((await isRead("sitemap", "sitemap")) ? [] : ["sitemap"])];
  },
  async run(unit, context) {
    const { displayUrl, host } = await siteOf(context.siteId);
    if (unit === "robots") {
      const got = await visit(new URL(ROBOTS, displayUrl).href, context, { userAgent: AGENTS.browser, maxBytes: MB });
      const packed = got.answer ? await packedAnswer(got.answer) : null;
      return (tx) => keepProbe(tx, context, { kind: "file", address: ROBOTS }, got, { ...factsOf(got, host), text: robotsText(got) }, packed, true);
    }
    if (unit === "sitemap") {
      const { files, found } = await sitemapFiles((await robotsBefore(db, context.siteId)) ?? { status: 404, text: "" }, { start: displayUrl, host }, context);
      return (tx) => keepSitemap(tx, context, files, { total: found.addresses.length, partly: found.partly }, true);
    }
    const [, address] = split(unit);
    const pages = await pagesOf(context);
    const got = await visit(new URL(address, displayUrl).href, context, { userAgent: AGENTS.browser, maxBytes: PAGE_BYTES });
    const packed = got.answer ? await packedAnswer(got.answer) : null;
    return (tx) => keepProbe(tx, context, { kind: "page", address, pageId: pages.find((one) => one.address === address)!.id }, got, factsOf(got, host), packed, true);
  },
};

/** `after`: steps of the same run that read the same pages, so that no reading is paid twice. */
export const auditSteps = (after: string[]): StepDefinition[] => [probeSite, renderPages(after), judgeAccess];
