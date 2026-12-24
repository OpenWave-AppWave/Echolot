import { and, eq, inArray, isNull } from "drizzle-orm";
import { siteAddress } from "@/lib/site-address";
import { db, type Tx } from "@/platform/db/client";
import { fact, finding, page, pageReading } from "@/platform/db/schema";
import { askNow, readSerp } from "@/platform/providers/dataforseo";
import { ask } from "@/platform/providers/openrouter";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { type Claim, checkedClaims, checkedProfile, claimsQuestion, factKey, inStructuredData, numbersLeft, profileQuestion } from "./claims";
import type { Competition } from "./competitors";
import { languageOf, linksOf } from "./html";
import { marketOf } from "./market";
import { readAge, readListings, readShared, readTechnologies } from "./market-reads";
import { isEmpty } from "./page-text";
import { proposalsOf, propose, proposedBy } from "./proposal";
import { contentOf, keepText, keepVisit, type Packed, packed, readingsOf, readText, SITEMAP_BYTES, siteOf, usable, visit, visited } from "./readings";
import { contradictions, dataDiffers, type RegisterFact } from "./register";
import { chooseRoutes, SITEMAP_ROWS, sitemapOf, sitemapsIn } from "./routes";
import { sentencesOf, wordsOf } from "@/lib/text";

/** Sitemaps read from an index: a big website has hundreds, and eight pages are wanted. */
const CHILD_SITEMAPS = 5;
const MB = 1024 * 1024;
const PROFILE_CHARACTERS = 20_000;

const readHome: StepDefinition = {
  key: "read_home",
  units: () => ["home", "map"],
  async run(unit, context) {
    const { siteId } = context;
    const site = await siteOf(siteId);
    const homePath = new URL(site.displayUrl).pathname;
    if (unit === "home") {
      const got = await packed(await visit(site.displayUrl, context), "html");
      return async (tx) => {
        const [home] = await tx.insert(page).values({ siteId, address: homePath, kind: "home", studied: true }).onConflictDoUpdate({ target: [page.siteId, page.address], set: { kind: "home", studied: true } }).returning();
        await keepVisit(tx, context, "html", homePath, got, home.id);
      };
    }
    const home = await visited(context, "html", homePath);
    // Where the home page leads on the way is where its pages are.
    const start = home?.address ?? site.displayUrl;
    const robots = await visit(new URL("/robots.txt", start).href, context, MB);
    const maps = robots.answer?.status === 200 ? sitemapsIn(robots.answer.text) : [];
    const first = maps.find((address) => siteAddress(address)?.host === site.host) ?? new URL("/sitemap.xml", start).href;
    const sitemaps: { address: string; got: Packed }[] = [];
    let left = SITEMAP_BYTES;
    // Only the addresses of a sitemap are held on to; its text is packed at once.
    const read = async (address: string) => {
      const got = await visit(address, context, Math.max(left, 1));
      left -= Buffer.byteLength(got.answer?.text ?? "");
      sitemaps.push({ address, got: await packed(got, "sitemap") });
      return got.answer?.status === 200 ? sitemapOf(got.answer.text) : { index: false, addresses: [] };
    };
    const main = await read(first);
    const rows = main.index ? [] : main.addresses;
    if (main.index) for (const address of main.addresses.filter((one) => siteAddress(one)?.host === site.host).slice(0, CHILD_SITEMAPS)) for (const row of (await read(address)).addresses) rows.push(row);
    const keptRobots = await packed(robots, "robots");
    const routes = chooseRoutes({ home: new URL(homePath, start).href, basePath: site.basePath, links: home ? linksOf(home.text, home.address) : [], sitemap: rows.slice(0, SITEMAP_ROWS) });
    return async (tx) => {
      await keepVisit(tx, context, "robots", new URL("/robots.txt", start).href, keptRobots);
      for (const { address, got } of sitemaps) await keepVisit(tx, context, "sitemap", address, got);
      // Pages somebody has confirmed or corrected are not chosen again.
      if (site.confirmedAt) return;
      await tx.update(page).set({ studied: false }).where(and(eq(page.siteId, siteId), eq(page.studied, true)));
      for (const { address, kind } of routes) await tx.insert(page).values({ siteId, address, kind, studied: true }).onConflictDoUpdate({ target: [page.siteId, page.address], set: { kind, studied: true } });
    };
  },
};

const studied = (siteId: string) => db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true))).orderBy(page.createdAt, page.address);

const readPages: StepDefinition = {
  key: "read_pages",
  provider: "dataforseo",
  needs: ["read_home"],
  atOnce: 6,
  async units({ siteId }) {
    const pages = await studied(siteId);
    return pages.flatMap(({ address, kind }) => (kind === "home" ? [`plain ${address}`, `js ${address}`] : [`html ${address}`, `plain ${address}`]));
  },
  async run(unit, context) {
    const { siteId } = context;
    const [how, address] = [unit.slice(0, unit.indexOf(" ")) as "html" | "plain" | "js", unit.slice(unit.indexOf(" ") + 1)];
    const site = await siteOf(siteId);
    const [found] = await db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.address, address)));
    const url = new URL(address, site.displayUrl).href;
    if (how === "html") {
      const got = await packed(await visit(url, context), "html");
      return (tx) => keepVisit(tx, context, how, address, got, found.id);
    }
    const home = await visited(context, "html", new URL(site.displayUrl).pathname);
    const language = site.language ?? (home && languageOf(home.text));
    const text = await readText(url, how === "js", language, context, unit);
    // A page that is empty without JavaScript is read with it, so that what it says is not taken for missing; so is one whose facts came that way.
    const second = how === "plain" && found.kind !== "home" && !text.problem && (isEmpty(text) || (await hasScriptedFacts(found.id))) ? await readText(url, true, language, context, `js ${address}`) : null;
    return async (tx) => {
      await keepText(tx, context, how, address, found.id, text);
      if (second) await keepText(tx, context, "js", address, found.id, second);
    };
  },
};

const hasScriptedFacts = async (pageId: string) => (await db.select({ id: fact.id }).from(fact).innerJoin(pageReading, eq(pageReading.id, fact.pageReadingId)).where(and(eq(fact.pageId, pageId), isNull(fact.until), eq(pageReading.how, "js"))).limit(1)).length > 0;

/** The current facts the site itself says. */
const openFacts = (tx: Pick<Tx, "select">, siteId: string) => tx.select().from(fact).where(and(eq(fact.siteId, siteId), eq(fact.source, "site"), isNull(fact.until)));

type Content = NonNullable<Awaited<ReturnType<typeof contentOf>>>;
/** Rows of one insert: the database takes 65 535 values. */
const BATCH = 1000;
/** Adds what the register does not have of this page yet. Every page keeps its own, so that one page may change alone. */
async function addFacts(tx: Tx, siteId: string, { page: { id: pageId }, reading, data }: Content, claims: Claim[], modelCallId: string | null) {
  const open = await openFacts(tx, siteId);
  const here = new Set(open.filter((one) => one.pageId === pageId).map(factKey));
  // What a person has confirmed on one page is confirmed wherever the website repeats it.
  const confirmed = new Map(open.filter((one) => one.confirmedAt).map((one) => [factKey(one), { confirmedAt: one.confirmedAt, confirmedBy: one.confirmedBy }]));
  const repeated = data && inStructuredData(data);
  const rows = claims.filter((one) => !here.has(factKey(one))).map((one) => ({ ...one, siteId, source: "site" as const, pageId, pageReadingId: reading.id, modelCallId, inStructuredData: repeated && repeated(one), ...confirmed.get(factKey(one)) }));
  for (let i = 0; i < rows.length; i += BATCH) await tx.insert(fact).values(rows.slice(i, i + BATCH));
}

const readFacts: StepDefinition = {
  key: "read_facts",
  provider: "openrouter",
  needs: ["read_pages"],
  atOnce: 5,
  async units({ runId }) {
    const pages = (await readingsOf(runId)).filter(usable);
    if (!pages.length) throw new StepError("final", "site_not_read");
    return ["profile", ...pages.map(({ page: { address } }) => `facts ${address}`)];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const readings = await readingsOf(runId);
    if (unit === "profile") {
      const pages = (await Promise.all(readings.map(contentOf))).filter((one) => one !== null);
      const texts = pages.map(({ page: { address }, text }) => `${address}\n${text.slice(0, PROFILE_CHARACTERS)}`).join("\n\n");
      const { result } = await ask(profileQuestion(texts), { siteId, runStepId, unit, signal });
      const profile = checkedProfile(result, pages.map(({ text }) => text).join("\n"));
      return (tx) => propose(tx, context, "profile", profile);
    }
    const content = await contentOf(readings.find(({ page: { address } }) => unit === `facts ${address}`)!);
    if (!content) throw new StepError("unit", "raw_answer_gone");
    const { result, callId } = await ask(claimsQuestion(content.text), { siteId, runStepId, unit, signal });
    const { kept, dropped } = checkedClaims(result.claims, content.text);
    return async (tx) => {
      await addFacts(tx, siteId, content, kept, callId);
      await tx.update(pageReading).set({ droppedClaims: dropped }).where(eq(pageReading.id, content.reading.id));
    };
  },
};

/** Which part of the method a contradiction belongs to: whether an assistant understands the firm. */
const UNDERSTANDING = 4;

const buildRegister: StepDefinition = {
  key: "build_register",
  needs: ["read_facts"],
  units: () => ["register"],
  async run(_, { siteId, runId }) {
    const contents = (await Promise.all((await readingsOf(runId)).map(contentOf))).filter((one) => one !== null);
    const all = await db.select().from(page).where(eq(page.siteId, siteId));
    const ways = new Map((await db.select({ id: pageReading.id, how: pageReading.how }).from(pageReading).where(eq(pageReading.siteId, siteId))).map(({ id, how }) => [id, how]));
    const contentAt = new Map(contents.map((one) => [one.page.id, one]));
    const saidOn = new Map(contents.map(({ page: { id }, said }) => [id, wordsOf(said)]));
    const seen = new Map<string, boolean>();
    const standsNow = ({ id, pageId, quote }: typeof fact.$inferSelect) => {
      if (!seen.has(id)) seen.set(id, saidOn.get(pageId!)?.(quote!) ?? false);
      return seen.get(id)!;
    };
    return async (tx) => {
      // Only a page that was read, and read the same way, can show that a sentence has left it.
      const open = await openFacts(tx, siteId);
      const left = open.filter((one) => contentAt.get(one.pageId!)?.ways.includes(ways.get(one.pageReadingId ?? "") ?? "plain") && !standsNow(one));
      const elsewhere = new Set(open.filter(standsNow).map(factKey));
      const gone = left.filter((one) => one.confirmedAt && !elsewhere.has(factKey(one)));
      const closed = left.filter((one) => !gone.includes(one)).map(({ id }) => id);
      if (closed.length) await tx.update(fact).set({ until: new Date() }).where(inArray(fact.id, closed));
      for (const content of contents) await addFacts(tx, siteId, content, numbersLeft(sentencesOf(content.text), (await openFacts(tx, siteId)).filter((one) => one.pageId === content.page.id)), null);

      type Known = RegisterFact & { pageId: string; read: boolean };
      const goneIds = new Set(gone.map(({ id }) => id));
      const facts = (await openFacts(tx, siteId))
        .filter(({ id }) => !goneIds.has(id))
        .map((one): Known => ({ ...one, pageId: one.pageId!, address: all.find(({ id }) => id === one.pageId)?.address ?? null, read: standsNow(one) }))
        .sort((a, b) => Number(b.read) - Number(a.read) || (a.address ?? "").localeCompare(b.address ?? ""));
      type Side = { factId: string | null; value: string; address: string | null; /** Seen in this run. */ read: boolean };
      const sideOf = ({ id, value, address, read }: Known): Side => ({ factId: id, value, address, read });
      const add = async (code: string, subject: string | null, sides: Side[], pageId: string, sure: boolean, inData = false) => {
        const { reading, rawResponseId, html } = contentAt.get(pageId) ?? {};
        const measured = inData ? html && { tool: "read_website", at: html.at, how: html.how, raw: html.rawResponseId } : reading && { tool: "page_text", at: reading.at, how: reading.how, raw: rawResponseId };
        await tx.insert(finding).values({
          siteId, runId, pageId, stage: UNDERSTANDING, strength: "strong", receiver: "task", code, details: { subject, sides },
          ...(sure && measured?.raw && sides.every(({ read }) => read)
            ? { evidence: "confirmed" as const, tool: measured.tool, measuredAt: measured.at, parameters: { address: reading!.address, how: measured.how }, rawResponseId: measured.raw }
            : { evidence: "hypothesis" as const, confirmedBy: "owner_answer" }),
        });
      };
      // The same words on six pages are one side.
      const once = [...new Map(facts.toReversed().map((one) => [factKey(one), one])).values()].toReversed();
      for (const { code, subject, facts: sides } of contradictions(once)) await add(code, subject, (sides as Known[]).map(sideOf), (sides[0] as Known).pageId, code !== "price_to_check");
      for (const { page: { id }, data } of contents)
        for (const { code, subject, said, fact: shown } of dataDiffers(data ?? [], facts.filter(({ pageId }) => pageId === id))) await add(`data_${code}`, subject, [sideOf(shown as Known), { factId: null, value: said, address: null, read: true }], id, true, true);
      for (const one of new Map(gone.map((one) => [factKey(one), one])).values()) await add("confirmed_fact_gone", one.subject, [{ factId: one.id, value: one.value, address: all.find(({ id }) => id === one.pageId)?.address ?? null, read: true }], one.pageId!, true);
    };
  },
};

/** Searches for the most important services: what a customer types, not the firm's name. */
const SERVICE_SEARCHES = 3;
const DEPTH = 10;

const readMarket: StepDefinition = {
  key: "read_market",
  provider: "dataforseo",
  needs: ["read_facts"],
  atOnce: 6,
  async units(context) {
    // Nothing is asked about the market until it is known what, where and for whom the site is.
    const { asks } = (await competitionOf(context)) ?? (await startCompetition(context));
    return ["technologies", "age", "listing", ...(asks.brand ? ["brand"] : []), ...asks.queries.map((_, i) => `service ${i}`), "shared"];
  },
  async run(unit, context) {
    const { siteId, runStepId, signal } = context;
    const asker = { siteId, runStepId, unit, signal };
    const { host } = await siteOf(siteId);
    const name = host.replace(/:\d+$/, "");
    if (unit === "technologies") {
      const answer = await askNow({ endpoint: "domain_technologies", params: { target: name }, rhythm: "monthly" }, asker);
      return (tx) => propose(tx, context, "technologies", readTechnologies(answer));
    }
    if (unit === "age") {
      // It does not change, so it is asked once.
      if ((await proposalsOf(siteId)).domain_age) return;
      const answer = await askNow({ endpoint: "domain_age", params: { filters: ["domain", "=", name], limit: 1 }, rhythm: "monthly" }, asker);
      return (tx) => propose(tx, context, "domain_age", readAge(answer));
    }
    if (unit === "listing") {
      const answer = await askNow({ endpoint: "listings", params: { filters: ["domain", "=", name], limit: 10 }, rhythm: "monthly" }, asker);
      return (tx) => propose(tx, context, "listing", readListings(answer));
    }
    const { market, asks } = (await competitionOf(context))!;
    const place = { location_code: market.locationCode, language_code: market.language };
    if (unit === "shared") {
      try {
        // This part of the provider knows countries only.
        const answer = await askNow({ endpoint: "site_competitors", params: { target: name, location_code: asks.countryCode, language_code: market.language, exclude_top_domains: true, limit: 20 }, rhythm: "monthly" }, asker);
        return (tx) => addCompetition(tx, context, (now) => ({ ...now, shared: readShared(answer) }));
      } catch (error) {
        // A country or language it has no data for says nothing about the site.
        if (error instanceof StepError && error.code === "not_supported") return;
        throw error;
      }
    }
    const query = unit === "brand" ? asks.brand! : asks.queries[Number(unit.slice("service ".length))];
    const serp = readSerp(await askNow({ endpoint: "google_results", params: { keyword: query, ...place, device: "desktop", depth: DEPTH, load_async_ai_overview: false }, rhythm: "weekly" }, asker));
    const organic = serp.organic.state === "present" ? serp.organic.items.map(({ domain, rank_group: rank }) => ({ host: domain, rank })) : [];
    const listings = serp.local_pack.state === "unknown" ? null : serp.local_pack.state === "present" ? serp.local_pack.items.map(({ title, domain, cid }) => ({ name: title ?? "", host: domain ?? null, cid: cid ?? null })) : [];
    if (serp.organic.state === "unknown") throw new StepError("unit", "not_understood");
    if (unit === "brand") {
      const own = (one: string) => one === name || one.endsWith(`.${name}`);
      return (tx) => propose(tx, context, "brand_search", { market, query, ownRank: organic.find(({ host: one }) => own(one))?.rank ?? null, others: organic.filter(({ host: one }) => !own(one)), listings: (listings ?? []).filter(({ host: one }) => !one || !own(one)).map(({ name: title, host: one }) => ({ name: title, host: one })) });
    }
    return (tx) => addCompetition(tx, context, (now) => ({ ...now, searches: [...now.searches.filter((one) => one.query !== query), { query, organic, maps: listings }] }));
  },
};

/** What this run has asked and got so far; null before it starts, whatever an earlier one has left. */
async function competitionOf({ siteId, runId }: StepContext, on: Pick<Tx, "select"> = db): Promise<Competition | null> {
  return (await proposedBy(on, siteId, "competitors")) === runId ? ((await proposalsOf(siteId, on)).competitors ?? null) : null;
}
async function startCompetition(context: StepContext): Promise<Competition> {
  const { country, language, locationCode, city, countryCode, brand, services, businessType } = await marketOf(context.siteId);
  const queries = services.slice(0, SERVICE_SEARCHES).map((service) => [service, businessType === "local_service" && city].filter(Boolean).join(" "));
  const started: Competition = { market: { country, language, locationCode, city }, asks: { brand, queries, countryCode }, searches: [], shared: null };
  await db.transaction((tx) => propose(tx, context, "competitors", started));
  return started;
}
async function addCompetition(tx: Tx, context: StepContext, add: (now: Competition) => Competition) {
  await propose(tx, context, "competitors", add((await competitionOf(context, tx))!));
}

export const RECOGNITION_STEPS: StepDefinition[] = [readHome, readPages, readFacts, buildRegister, readMarket];
