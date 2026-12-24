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
import { type Market, marketOf } from "./market";
import { readAge, readListings, readShared, readTechnologies } from "./market-reads";
import { isEmpty } from "./page-text";
import { proposalsOf, propose, proposedBy } from "./proposal";
import { contentOf, keepText, keepVisit, readingsOf, readText, siteOf, usable, visit, visited } from "./readings";
import { contradictions, dataDiffers, type RegisterFact } from "./register";
import { chooseRoutes, SITEMAP_ROWS, sitemapOf, sitemapsIn } from "./routes";
import { sentencesOf, stands } from "./text";

/** Sitemaps read from an index: a big website has hundreds, and eight pages are wanted. */
const CHILD_SITEMAPS = 5;
const PROFILE_CHARACTERS = 20_000;

const readHome: StepDefinition = {
  key: "read_home",
  units: () => ["home", "map"],
  async run(unit, context) {
    const { siteId } = context;
    const site = await siteOf(siteId);
    const homePath = new URL(site.displayUrl).pathname;
    if (unit === "home") {
      const got = await visit(site.displayUrl, context);
      return async (tx) => {
        const [home] = await tx.insert(page).values({ siteId, address: homePath, kind: "home", studied: true }).onConflictDoUpdate({ target: [page.siteId, page.address], set: { kind: "home", studied: true } }).returning();
        await keepVisit(tx, context, "html", homePath, got, home.id);
      };
    }
    const home = await visited(context, "html", homePath);
    // Where the home page leads on the way is where its pages are.
    const start = home?.address ?? site.displayUrl;
    const robots = await visit(new URL("/robots.txt", start).href, context, "robots");
    const maps = robots.answer?.status === 200 ? sitemapsIn(robots.answer.text) : [];
    const first = maps.find((address) => siteAddress(address)?.host === site.host) ?? new URL("/sitemap.xml", start).href;
    const sitemaps = [{ address: first, got: await visit(first, context, "sitemap") }];
    const rows: string[] = [];
    const main = sitemaps[0].got.answer;
    if (main?.status === 200) {
      const { index, addresses } = sitemapOf(main.text);
      if (!index) rows.push(...addresses);
      else {
        for (const address of addresses.filter((one) => siteAddress(one)?.host === site.host).slice(0, CHILD_SITEMAPS)) sitemaps.push({ address, got: await visit(address, context, "sitemap") });
        for (const { got } of sitemaps.slice(1)) if (got.answer?.status === 200) rows.push(...sitemapOf(got.answer.text).addresses);
      }
    }
    const routes = chooseRoutes({ home: new URL(homePath, start).href, basePath: site.basePath, links: home ? linksOf(home.text, home.address) : [], sitemap: rows.slice(0, SITEMAP_ROWS) });
    return async (tx) => {
      await keepVisit(tx, context, "robots", new URL("/robots.txt", start).href, robots);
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
      const got = await visit(url, context);
      return (tx) => keepVisit(tx, context, how, address, got, found.id);
    }
    const home = await visited(context, "html", new URL(site.displayUrl).pathname);
    const language = site.language ?? (home && languageOf(home.text));
    const text = await readText(url, how === "js", language, context, unit);
    // A page that is empty without JavaScript is read with it, so that what it says is not taken for missing.
    const second = how === "plain" && found.kind !== "home" && isEmpty(text) ? await readText(url, true, language, context, `js ${address}`) : null;
    return async (tx) => {
      await keepText(tx, context, how, address, found.id, text);
      if (second) await keepText(tx, context, "js", address, found.id, second);
    };
  },
};

/** The current facts the site itself says. */
const openFacts = (tx: Pick<Tx, "select">, siteId: string) => tx.select().from(fact).where(and(eq(fact.siteId, siteId), eq(fact.source, "site"), isNull(fact.until)));

type Content = NonNullable<Awaited<ReturnType<typeof contentOf>>>;
/** Adds what the register does not have yet. The same sentence of every footer is one fact. */
async function addFacts(tx: Tx, siteId: string, { page: { id: pageId }, reading, data }: Content, claims: Claim[], modelCallId: string | null) {
  const known = new Set((await openFacts(tx, siteId)).map(factKey));
  const rows = claims.filter((one) => !known.has(factKey(one))).map((one) => ({ ...one, siteId, source: "site" as const, pageId, pageReadingId: reading.id, modelCallId, inStructuredData: data && inStructuredData(one.value, data) }));
  if (rows.length) await tx.insert(fact).values(rows);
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
    return async (tx) => {
      const gone: (typeof fact.$inferSelect)[] = [];
      for (const content of contents) {
        // Only a page that was read can show that a sentence has left it.
        const left = (await openFacts(tx, siteId)).filter((one) => one.pageId === content.page.id && !stands(one.quote!, content.text));
        gone.push(...left.filter(({ confirmedAt }) => confirmedAt));
        const closed = left.filter(({ confirmedAt }) => !confirmedAt).map(({ id }) => id);
        if (closed.length) await tx.update(fact).set({ until: new Date() }).where(inArray(fact.id, closed));
        await addFacts(tx, siteId, content, numbersLeft(sentencesOf(content.text), await openFacts(tx, siteId)), null);
      }
      const evidence = new Map(contents.map((one) => [one.page.id, one]));
      const facts = (await openFacts(tx, siteId)).map((one): RegisterFact & { pageId: string } => ({ ...one, pageId: one.pageId!, address: all.find(({ id }) => id === one.pageId)?.address ?? null })).sort((a, b) => (a.address ?? "").localeCompare(b.address ?? ""));
      const add = async (code: string, subject: string | null, sides: { value: string; address: string | null }[], pageId: string, sure = true) => {
        const { reading, rawResponseId } = evidence.get(pageId) ?? {};
        await tx.insert(finding).values({
          siteId, runId, pageId, stage: UNDERSTANDING, strength: "strong", receiver: "task", code, details: { subject, sides },
          ...(sure && reading && rawResponseId ? { evidence: "confirmed" as const, tool: "page_text", measuredAt: reading.at, parameters: { address: reading.address, how: reading.how }, rawResponseId } : { evidence: "hypothesis" as const, confirmedBy: "owner_answer" }),
        });
      };
      for (const { code, subject, facts: sides } of contradictions(facts)) await add(code, subject, sides.map(({ value, address }) => ({ value, address })), (sides[0] as (typeof facts)[number]).pageId, code !== "price_to_check");
      for (const { page: { id, address }, data } of contents)
        for (const { code, subject, said, fact: shown } of dataDiffers(data ?? [], facts.filter(({ pageId }) => pageId === id))) await add(`data_${code}`, subject, [{ value: shown.value, address }, { value: said, address: null }], id);
      for (const { value, pageId, subject } of gone) await add("confirmed_fact_gone", subject, [{ value, address: all.find(({ id }) => id === pageId)?.address ?? null }], pageId!);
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
  async units({ siteId }) {
    // Nothing is asked about the market until it is known what, where and for whom the site is.
    const market = await marketOf(siteId);
    const site = await siteOf(siteId);
    const { domain_age: age } = await proposalsOf(siteId);
    const services = market.services.slice(0, SERVICE_SEARCHES).map((_, i) => `service ${i}`);
    return ["technologies", ...(age ? [] : ["age"]), "listing", ...((site.brand ?? market.brand) ? ["brand"] : []), ...services, "shared"];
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
      const answer = await askNow({ endpoint: "domain_age", params: { filters: ["domain", "=", name], limit: 1 }, rhythm: "monthly" }, asker);
      return (tx) => propose(tx, context, "domain_age", readAge(answer));
    }
    if (unit === "listing") {
      const answer = await askNow({ endpoint: "listings", params: { filters: ["domain", "=", name], limit: 10 }, rhythm: "monthly" }, asker);
      return (tx) => propose(tx, context, "listing", readListings(answer));
    }
    const market = await marketOf(siteId);
    const place = { location_code: market.locationCode, language_code: market.language };
    if (unit === "shared") {
      try {
        // This part of the provider knows countries only.
        const answer = await askNow({ endpoint: "site_competitors", params: { target: name, location_code: market.countryCode, language_code: market.language, exclude_top_domains: true, limit: 20 }, rhythm: "monthly" }, asker);
        return (tx) => addCompetition(tx, context, market, (now) => ({ ...now, shared: readShared(answer) }));
      } catch (error) {
        // A country or language it has no data for says nothing about the site.
        if (error instanceof StepError && error.code === "not_supported") return;
        throw error;
      }
    }
    const query = unit === "brand" ? market.brand! : [market.services[Number(unit.slice("service ".length))], market.businessType === "local_service" && market.city].filter(Boolean).join(" ");
    const serp = readSerp(await askNow({ endpoint: "google_results", params: { keyword: query, ...place, device: "desktop", depth: DEPTH, load_async_ai_overview: false }, rhythm: "weekly" }, asker));
    const organic = serp.organic.state === "present" ? serp.organic.items.map(({ domain, rank_group: rank }) => ({ host: domain, rank })) : [];
    const listings = serp.local_pack.state === "present" ? serp.local_pack.items.map(({ title, domain, cid }) => ({ name: title ?? "", host: domain ?? null, cid: cid ?? null })) : [];
    if (serp.organic.state === "unknown") throw new StepError("unit", "not_understood");
    if (unit === "brand") {
      const own = (one: string) => one.replace(/^www\./, "") === name;
      return (tx) => propose(tx, context, "brand_search", { market: shown(market), query, ownRank: organic.find(({ host: one }) => own(one))?.rank ?? null, others: organic.filter(({ host: one }) => !own(one)), listings: listings.filter(({ host: one }) => !one || !own(one)).map(({ name: title, host: one }) => ({ name: title, host: one })) });
    }
    return (tx) => addCompetition(tx, context, market, (now) => ({ ...now, searches: [...now.searches.filter((one) => one.query !== query), { query, organic, maps: listings }] }));
  },
};

const shown = ({ country, language, locationCode, city }: Market): Competition["market"] => ({ country, language, locationCode, city });

/** The searches of one run are put together; those of an earlier run are left behind. */
async function addCompetition(tx: Tx, { siteId, runId }: StepContext, market: Market, add: (now: Competition) => Competition) {
  const { competitors } = await proposalsOf(siteId, tx);
  const mine = competitors && (await proposedBy(tx, siteId, "competitors")) === runId;
  await propose(tx, { siteId, runId }, "competitors", add(mine ? competitors : { market: shown(market), searches: [], shared: null }));
}

export const RECOGNITION_STEPS: StepDefinition[] = [readHome, readPages, readFacts, buildRegister, readMarket];
