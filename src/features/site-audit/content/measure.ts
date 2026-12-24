import { MEASURED_OFFERS } from "./limits";
import { probes } from "../outside/kept";
import { eq } from "drizzle-orm";
import { gzipSync } from "node:zlib";
import { db } from "@/platform/db/client";
import { rawResponse, run, site, siteProbe } from "@/platform/db/schema";
import { takeTurn } from "@/platform/net/turn";
import { type Answer, askNow, fetchPicture, OF_THE_WEBSITE, queueStep } from "@/platform/providers/dataforseo";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { type About, keep, split } from "../outside/kept";
import { type CrawledLink, crawlFacts, nextOf, pictureIn, readCrawl, readCrawlLinks, readCrawlPages, readLighthouse } from "./reads";
import { citedPages, openedPages } from "./steps";

// What the provider measures with a browser of its own. It refuses a second visit to a website while the first is under way,
// so everything here goes one after another, and the walk through the whole website comes last.

const FIRMS = 2;
/** One measurement of a page may differ from the next by ten points, so what is compared later is the middle of five. */
const TIMES = { point_zero: 5, monthly: 5 } as Partial<Record<string, number>>;

async function chosen(runId: string) {
  const pages = await openedPages(runId);
  const offers = pages.filter(({ pageKind }) => pageKind === "offer" || pageKind === "pricing").slice(0, MEASURED_OFFERS);
  const home = pages.find(({ pageKind }) => pageKind === "home");
  return { home, offers, all: [...(home ? [home] : []), ...offers] };
}
const siteOf = async (siteId: string) => (await db.select().from(site).where(eq(site.id, siteId)))[0]!;

/** What the website did to the provider's reader is a result; a trouble of the provider is not. */
async function orWebsite(context: StepContext, about: About, work: () => Promise<StoreUnit>): Promise<StoreUnit> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof StepError) || !OF_THE_WEBSITE.includes(error.code)) throw error;
    return async (tx) => void (await tx.insert(siteProbe).values({ siteId: context.siteId, runId: context.runId, ...about, problem: error.code, at: new Date() }));
  }
}

const measurePages: StepDefinition = {
  key: "measure_pages",
  provider: "dataforseo",
  needs: ["render_pages", "reread_site", "read_content"],
  apart: true,
  async units({ siteId, runId }) {
    const [{ all }, firms, [{ kind }], visited] = await Promise.all([chosen(runId), citedPages(siteId, runId), db.select({ kind: run.kind }).from(run).where(eq(run.id, runId)), probes(runId, "firm_content")]);
    const closed = new Set(visited.filter(({ problem }) => problem === "robots_refused").map(({ address }) => address));
    if (!all.length) throw new StepError("skip", "nothing_to_read");
    const times = TIMES[kind] ?? 1;
    return [...all.flatMap(({ address }) => Array.from({ length: times }, (_, i) => `own ${i + 1} ${address}`)), // A page that its website closes to Echolot is not measured either.
      ...firms.slice(0, FIRMS).filter(({ url }) => !closed.has(url)).map(({ url }) => `firm 1 ${url}`)];
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [whose, rest] = split(unit);
    const [time, address] = split(rest);
    const { displayUrl } = await siteOf(siteId);
    const url = new URL(address, displayUrl).href;
    const own = whose === "own" ? (await openedPages(runId)).find((one) => one.address === address) : null;
    const firm = whose === "firm" ? (await citedPages(siteId, runId)).find((one) => one.url === address) : null;
    if (!own && !firm) return;
    const about: About = own ? { kind: "lighthouse", address: rest, pageId: own.pageId! } : { kind: "firm_lighthouse", address: rest, firmId: firm!.firmId };
    return orWebsite(context, about, async () => {
      await takeTurn(new URL(url).hostname, signal);
      const got = await askNow({ endpoint: "lighthouse", params: { url, for_mobile: true, categories: ["performance", "accessibility"] }, rhythm: "always_new", repeat: Number(time) }, { siteId, runStepId, unit, signal });
      return keep(context, about, got, readLighthouse(got));
    });
  },
};

const SCREENS = { phone: { browser_screen_width: 390, browser_screen_height: 844 }, wide: { browser_screen_width: 1440, browser_screen_height: 900 } } as const;
const takePictures: StepDefinition = {
  key: "take_pictures",
  provider: "dataforseo",
  needs: ["measure_pages"],
  apart: true,
  async units({ runId }) {
    const { home, offers } = await chosen(runId);
    const pages = [home, offers[0]].flatMap((one) => one ?? []);
    if (!pages.length) throw new StepError("skip", "nothing_to_read");
    return pages.flatMap(({ address }) => [`phone ${address}`, `wide ${address}`]);
  },
  async run(unit, context) {
    const { siteId, runId, runStepId, signal } = context;
    const [screen, address] = split(unit);
    const { displayUrl, language } = await siteOf(siteId);
    const url = new URL(address, displayUrl).href;
    const row = (await openedPages(runId)).find((one) => one.address === address);
    if (!row) return;
    const about: About = { kind: "picture", address: unit, pageId: row.pageId! };
    return orWebsite(context, about, async () => {
      await takeTurn(new URL(url).hostname, signal);
      const got = await askNow({ endpoint: "page_picture", params: { url, ...SCREENS[screen as keyof typeof SCREENS], browser_screen_scale_factor: 1, full_page_screenshot: false, ...(language && { accept_language: language }) }, rhythm: "always_new", repeat: 1 }, { siteId, runStepId, unit, signal });
      const waits = pictureIn(got);
      if (!waits) throw new StepError("unit", "picture_empty");
      const { type, bytes } = await fetchPicture(waits);
      // As JSON, like every raw answer, so that the export and the removal of old ones know what to do with it.
      const text = Buffer.from(JSON.stringify({ type, base64: bytes.toString("base64") }));
      return async (tx) => {
        const [raw] = await tx.insert(rawResponse).values({ siteId, body: gzipSync(text), bytes: text.length }).returning({ id: rawResponse.id });
        await tx.insert(siteProbe).values({ siteId, runId, ...about, facts: { type, size: bytes.length }, rawResponseId: raw.id, callId: got.callId, at: got.readAt ?? new Date() });
      };
    });
  },
};

const MOST_PAGES = 500;
/** Parts of the list of links, a thousand each. */
const PARTS = 25;
const crawlSite: StepDefinition = {
  ...queueStep({
    key: "crawl_site",
    async questions({ siteId }) {
      const { host, language } = await siteOf(siteId);
      return { site: { endpoint: "site_crawl", params: { target: host, max_crawl_pages: MOST_PAGES, respect_sitemap: true, crawl_delay: 2000, ...(language && { accept_language: language }) }, rhythm: "monthly" } };
    },
    async store(_, first, context) {
      const { siteId, runStepId, signal } = context;
      const got = await first();
      const about: About = { kind: "crawl", address: "site" };
      const summary = readCrawl(got);
      if (summary.status !== "no_errors" || !summary.crawled || !got.taskId) return keep(context, about, got, crawlFacts(summary, [], [], true));
      // The lists are free, and a crawl shared by two runs of one week gives them the same.
      const id = got.taskId;
      const asker = (unit: string) => ({ siteId, runStepId, unit, signal });
      const pages = await askNow({ endpoint: "crawl_pages", params: { id, limit: 1000 }, rhythm: "monthly" }, asker("pages"));
      const links: CrawledLink[] = [];
      /** The calls that brought the lists: a finding about an address can be traced to them. */
      const listCalls = [pages.callId];
      let next: string | null = null;
      for (let part = 1; part <= PARTS; part++) {
        const list: Answer = await askNow({ endpoint: "crawl_links", params: { id, limit: 1000, filters: ["direction", "=", "internal"], ...(next && { search_after_token: next }) }, rhythm: "monthly" }, asker(`links ${part}`));
        listCalls.push(list.callId);
        for (const one of readCrawlLinks(list)) links.push(one);
        next = nextOf(list);
        if (!next) break;
      }
      return keep(context, about, got, { ...crawlFacts(summary, readCrawlPages(pages), links, next !== null), listCalls });
    },
  }),
  needs: ["take_pictures", "render_pages", "reread_site"],
  apart: true,
};

export const measuringSteps: StepDefinition[] = [measurePages, takePictures, crawlSite];
