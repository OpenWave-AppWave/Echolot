import { and, asc, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { linksOf, visibleText } from "@/lib/html";
import { isOwn, pageOf } from "@/lib/own-address";
import { storable } from "@/lib/storable";
import { accessOf, parseRobots, robotsState } from "@/lib/robots";
import { chooseRoutes, isAside, kindOf } from "@/lib/routes";
import { siteAddress } from "@/lib/site-address";
import { sitemapOf } from "@/lib/sitemap";
import { wordCount } from "@/lib/text";
import { db, type Tx } from "@/platform/db/client";
import { CHANGES } from "@/platform/db/rivals";
import { answer, answerSource, rawResponse, run, siteChange, siteProbe } from "@/platform/db/schema";
import { ROBOT_NAME } from "@/platform/net/read-website";
import { type OwnReading, packedAnswer, readSitemap, SITEMAP_BYTES, visit } from "@/platform/net/visit-website";
import { readRaw } from "@/platform/providers/raw-answer";
import { endedZero } from "@/platform/runs/start-run";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { AGENTS } from "../agents";
import { factsOf, type ProbeFacts } from "../probe";
import { type About, keep, MB, probes, split } from "./kept";
import { cut, type Results } from "./reads";
import { compareTitle, type Said, type Titles } from "./titles";
import { usOf } from "./us";

// The app's own visits, which cost nothing: own pages that others lead to, and the first picture of the competitors.

/** Own pages the assistants lead to, next to the sitemap. `kinds`: how many pages of each kind the sitemap names. */
export type CitedFacts = { total: number; partly: boolean; cited: number; isCapped: boolean; unlisted: string[]; kinds: Record<string, number>; named: { url: string; by: string[]; answers: number }[] };
const VISITED = 100;
const LONGEST_UNIT = 2000;
/** A page with fewer words in its HTML is filled in by a script. */
const FEWEST_WORDS = 20;
type Named = { url: string; page: string };
/** Every own address that an assistant or Google names, once. Those of the assistants come first. */
async function namedBy(siteId: string, runId: string) {
  const us = await usOf(siteId);
  const [cited, shown] = await Promise.all([
    db.select({ url: answerSource.url, title: answerSource.title, platform: answer.platform, at: answer.answeredAt }).from(answerSource).innerJoin(answer, eq(answer.id, answerSource.answerId)).where(and(eq(answer.runId, runId), eq(answer.state, "valid"), eq(answerSource.cited, true))).orderBy(asc(answer.platform), asc(answerSource.url)),
    probes(runId, "google", "phrase"),
  ]);
  const byAssistants = cited.map(({ url, title, platform, at }) => ({ url, title, by: platform as string, at: at ?? new Date(0) }));
  const byGoogle = shown.filter(({ address }) => address !== "bing").flatMap(({ facts, at }) => ((facts as Partial<Results>).organic ?? []).map(({ url, title }) => ({ url, title, by: "google", at })));
  const own = (rows: typeof byGoogle) => rows.filter(({ url }) => url.length <= LONGEST_UNIT && isOwn(url, us.own)).map((one) => ({ ...one, page: pageOf(one.url)! }));
  return { us, cited: own(byAssistants), shown: own(byGoogle) };
}
const once = (rows: Named[]) => [...new Map(rows.toReversed().map((one) => [one.page, one])).values()].toReversed();

/** Visits the own pages that assistants and Google lead to, and holds the titles they show against today's. */
export const visitCited = (after: string[]): StepDefinition => {
  const pagesOf = async (runId: string) => (await probes(runId, "page", "cited")).filter(({ agent, address }) => agent === "browser" && address !== "sitemap" && address !== "titles");
  const askedAs = (facts: unknown) => pageOf((facts as Partial<ProbeFacts>).asked ?? "");
  return {
    key: "visit_cited",
    needs: [...after, "probe_site", "render_pages", "read_google"],
    apart: true,
    async units({ siteId, runId }) {
      const { cited, shown } = await namedBy(siteId, runId);
      const known = new Set((await pagesOf(runId)).filter(({ kind }) => kind === "page").map(({ facts }) => askedAs(facts)));
      return [...once([...cited, ...shown]).filter(({ page }) => !known.has(page)).slice(0, VISITED).map(({ url }) => `page ${url}`), "sitemap", "titles"];
    },
    async run(unit, context) {
      const { siteId, runId } = context;
      const { us, cited, shown } = await namedBy(siteId, runId);
      if (unit.startsWith("page ")) {
        const [, url] = split(unit);
        const got = await visit(url, context, { userAgent: AGENTS.browser, maxBytes: 10 * MB });
        return keepVisit(context, { kind: "cited", address: url }, got, factsOf(got, us.site.host));
      }
      const all = once(cited);
      const pages = await pagesOf(runId);
      if (unit === "sitemap") {
        const files = (await probes(runId, "sitemap")).filter(({ rawResponseId, statusCode }) => rawResponseId && statusCode === 200);
        const { partly = true, total = 0 } = ((await probes(runId, "sitemap")).find(({ address }) => address === "sitemap")?.facts as { about?: { partly: boolean; total: number } } | undefined)?.about ?? {};
        const listed = new Set<string | null>();
        for (const { rawResponseId } of files) {
          const { index, addresses } = sitemapOf(((await readRaw(rawResponseId, 2 * SITEMAP_BYTES)) as { text?: string } | null)?.text ?? "");
          if (!index) for (const address of addresses) listed.add(pageOf(address));
        }
        const kinds: Record<string, number> = {};
        for (const page of listed) {
          const path = page?.includes("/") ? page.slice(page.indexOf("/")) : "/";
          if (path !== "/" && !isAside(path)) kinds[kindOf(path)] = (kinds[kindOf(path)] ?? 0) + 1;
        }
        const canonical = (page: string) => (pages.find(({ facts }) => askedAs(facts) === page)?.facts as Partial<ProbeFacts> | undefined)?.page?.canonical;
        const unlisted = all.filter(({ page }) => !listed.has(page) && !listed.has(pageOf(canonical(page) ?? ""))).map(({ url }) => url);
        return keep(context, { kind: "cited", address: unit }, null, { total, partly: partly || !total, cited: all.length, isCapped: all.length > VISITED, unlisted: unlisted.slice(0, VISITED), kinds, named: all.slice(0, VISITED).map(({ url, page }) => ({ url, by: [...new Set(cited.filter((one) => one.page === page).map(({ by }) => by))], answers: cited.filter((one) => one.page === page).length })) } satisfies CitedFacts);
      }
      const [rendered, since, changes, [{ createdAt }]] = await Promise.all([probes(runId, "plain", "js"), db.select({ pageId: siteProbe.pageId, first: sql<string | null>`min(${siteProbe.at})` }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.kind, "page"), eq(siteProbe.agent, "browser"), isNotNull(siteProbe.pageId), sql`${siteProbe.facts}->>'page' is not null`)).groupBy(siteProbe.pageId), db.select({ pageId: siteChange.pageId, at: siteChange.at }).from(siteChange).where(and(eq(siteChange.siteId, siteId), eq(siteChange.field, "title"), isNotNull(siteChange.pageId))), db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId))]);
      const readAs = (kind: "plain" | "js", pageId: string | null) => rendered.find((one) => one.kind === kind && one.pageId === pageId && pageId !== null && !one.problem)?.facts as { title?: string | null; words?: number | null } | undefined;
      const jsOf = (pageId: string | null) => readAs("js", pageId);
      const isPlain = (pageId: string | null) => {
        const [plain, js] = [readAs("plain", pageId), readAs("js", pageId)];
        return !!plain && !!js && (js.title ?? null) === (plain.title ?? null) && (js.words ?? Infinity) <= (plain.words ?? 0) * 1.5;
      };
      // Only studied pages are read with scripts. The others are judged as the studied ones turned out.
      const studied = [...new Set(rendered.map(({ pageId }) => pageId))];
      const isPlainSite = studied.length > 0 && studied.every(isPlain);
      const texts = new Map<string, string | null>();
      const said: Said[] = [];
      const seen = new Set<string>();
      for (const { url, page, title, by, at } of [...cited, ...shown]) {
        if (!title || seen.has(`${by} ${page} ${title}`)) continue;
        seen.add(`${by} ${page} ${title}`);
        const row = pages.find(({ facts }) => askedAs(facts) === page);
        const facts = (row?.facts as Partial<ProbeFacts> | undefined)?.page;
        // Of a page that is followed every change is known; of any other, only what it says today.
        // Known since before the title was read, and unchanged after it.
        const isFollowed = !!row?.pageId && since.some((one) => one.pageId === row.pageId && one.first !== null && new Date(one.first) <= at);
        const isSettled = at >= createdAt || (isFollowed && !changes.some((one) => one.pageId === row.pageId && one.at > at));
        const js = row && jsOf(row.pageId);
        const today = facts && { title: js?.title ?? facts.title, social: facts.socialTitle ?? null, headings: facts.headings };
        if (today && row?.rawResponseId && !texts.has(page)) {
          const text = visibleText(((await readRaw(row.rawResponseId, 40 * MB)) as { text?: string } | null)?.text ?? "");
          // What a script adds was not kept, so where scripts write anything no word is called gone.
          texts.set(page, wordCount(text) < FEWEST_WORDS || !(js ? isPlain(row.pageId) : isPlainSite) ? null : text);
        }
        said.push({ url, by, said: title, today: today?.title ?? null, rawId: row?.rawResponseId ?? null, ...compareTitle(title, today ?? null, { names: us.names, host: us.site.host, text: texts.get(page) ?? null, isSettled }) });
      }
      return keep(context, { kind: "cited", address: unit }, null, { said: said.slice(0, 2 * VISITED), named: said.length } satisfies Titles);
    },
  };
};

type Packed = Awaited<ReturnType<typeof packedAnswer>>;
async function storeVisit(tx: Tx, { siteId, runId }: StepContext, about: About, { answer: given, error }: OwnReading, facts: object, packed: Packed | null) {
  const [raw] = packed ? await tx.insert(rawResponse).values({ siteId, ...packed }).returning({ id: rawResponse.id }) : [];
  await tx.insert(siteProbe).values({ siteId, runId, ...about, finalAddress: given?.address, statusCode: given?.status, problem: error?.code, // What a stranger's page holds may be text that the database refuses.
    facts: JSON.parse(JSON.stringify(facts), storable) as Record<string, unknown>, rawResponseId: raw?.id, at: given?.at ?? new Date() });
}
export async function keepVisit(context: StepContext, about: About, got: OwnReading, facts: object): Promise<StoreUnit> {
  const packed = got.answer ? await packedAnswer(got.answer) : null;
  return (tx) => storeVisit(tx, context, about, got, facts, packed);
}

/** Which pages of a stranger's website the app may open under its own name, by the rules of that website. */
export const allowedBy = (robots: string, host: string) => {
  const rules = parseRobots(robots);
  return (address: string) => {
    const url = URL.parse(address);
    // Another website has rules of its own, which were not read.
    return !!url && siteAddress(address)?.host === host && accessOf(rules, ROBOT_NAME, url.pathname + url.search).allowed;
  };
};

/** Pages of a competitor that are studied each time, and new ones that are read once. */
const STUDIED = 8;
const NEW_PAGES = 5;
/** Addresses of a sitemap that are kept. In a longer one nothing is new or gone. */
const MOST_ADDRESSES = 5000;
const LONGEST_ADDRESS = 500;
type SitemapFacts = { total: number; partly: boolean; isCut: boolean; first: string[] };
/**
 * What the reading saw with which this one is compared: of the last comparison that has the firm, else of point zero. `pages`:
 * the studied ones that were still there. `listed`: every address of the sitemap, or null when nobody read them all.
 */
async function readBefore({ siteId, runId }: StepContext, firmId: string): Promise<{ pages: string[]; listed: string[] | null }> {
  const [compared] = await db.select({ runId: siteProbe.runId }).from(siteProbe).where(and(eq(siteProbe.siteId, siteId), eq(siteProbe.firmId, firmId), eq(siteProbe.kind, "firm"), eq(siteProbe.address, `${CHANGES} ${firmId}`), ne(siteProbe.runId, runId))).orderBy(desc(siteProbe.at)).limit(1);
  const before = compared?.runId ?? (await endedZero(siteId))?.id;
  if (!before || before === runId) return { pages: [], listed: null };
  const rows = await db.select({ kind: siteProbe.kind, address: siteProbe.address, status: siteProbe.statusCode, isNew: sql<string | null>`${siteProbe.facts}->>'isNew'`, facts: sql<Partial<SitemapFacts>>`case when ${siteProbe.kind} = 'firm_file' then ${siteProbe.facts} else '{}'::jsonb end` }).from(siteProbe).where(and(eq(siteProbe.runId, before), eq(siteProbe.firmId, firmId), inArray(siteProbe.kind, ["firm_page", "firm_file"]))).orderBy(asc(siteProbe.at));
  const list = rows.find(({ kind, address }) => kind === "firm_file" && address.startsWith("sitemap "))?.facts;
  return {
    pages: rows.filter(({ kind, status, isNew }) => kind === "firm_page" && !isNew && status !== 404 && status !== 410).map(({ address }) => address),
    listed: list?.total && list.first && !list.partly && !list.isCut ? list.first : null,
  };
}

/**
 * A picture of each competitor's website, with which later ones are compared: the same pages each time, and what is new. It is
 * a stranger's: the app comes under its own name, once a second, and stays out of whatever robots.txt closes to it.
 */
export const snapshotFirms: StepDefinition = {
  key: "snapshot_firms",
  atOnce: 5,
  apart: true,
  async units({ siteId }) {
    const hosts = (await usOf(siteId)).rivals.flatMap(({ host }) => host ?? []);
    if (!hosts.length) throw new StepError("skip", "no_competitors");
    return hosts;
  },
  async run(host, context) {
    const rival = (await usOf(context.siteId)).rivals.find((one) => one.host === host);
    if (!rival) return;
    const start = `https://${host}/`;
    const rows: Parameters<typeof storeVisit> extends [unknown, unknown, ...infer Rest] ? Rest[] : never = [];
    const add = async (kind: "firm_page" | "firm_file", address: string, got: OwnReading, facts: object) => void rows.push([{ kind, address, firmId: rival.id }, { ...got, ...(got.answer && { answer: { ...got.answer, text: "" } }) } as OwnReading, facts, got.answer ? await packedAnswer(got.answer) : null]);
    const store: StoreUnit = async (tx) => {
      for (const row of rows) await storeVisit(tx, context, ...row);
    };
    const robots = await visit(new URL("/robots.txt", start).href, context);
    const state = robotsState(robots.answer?.status ?? null, robots.answer?.text ?? "");
    await add("firm_file", `robots ${host}`, robots, { state });
    // A website that does not answer, or whose rules cannot be read, is left alone.
    if (state === "stops") return store;
    const mayRead = allowedBy(state === "read" ? robots.answer!.text : "", host);
    const refused = (address: string): StoreUnit => async (tx) => void (await tx.insert(siteProbe).values({ siteId: context.siteId, runId: context.runId, kind: "firm_page", address, firmId: rival.id, problem: "robots_refused", at: new Date() }));
    const closed: string[] = [];
    let home: OwnReading | null = null;
    if (mayRead(start)) {
      home = await visit(start, context, { mayFollow: mayRead });
      await add("firm_page", start, home, factsOf(home, host));
    } else closed.push(start);
    const files: OwnReading[] = [];
    const { addresses, partly } = await readSitemap(robots, { start, host }, context, async (_, got) => void files.push(got), mayRead);
    // What it names may change by the next month, so it is kept whole and said to be whole or not.
    for (const [i, got] of files.entries()) await add("firm_file", i ? `file ${i} ${host}` : `sitemap ${host}`, got, i ? {} : { total: addresses.length, partly, isCut: addresses.length > MOST_ADDRESSES, first: addresses.slice(0, MOST_ADDRESSES).flatMap((one) => cut(one, LONGEST_ADDRESS) ?? []) } satisfies SitemapFacts);
    const from = home?.answer?.status === 200 && siteAddress(home.answer.address)?.host === host ? home.answer : null;
    const routes = chooseRoutes({ home: from?.address ?? start, basePath: "", links: from ? linksOf(from.text, from.address) : [], sitemap: addresses }).slice(1);
    const before = await readBefore(context, rival.id);
    // A sitemap may hold what is no whole address.
    const isTheirs = (address: string) => URL.canParse(address) && siteAddress(address)?.host === host;
    const chosen = new Map([[pageOf(start), start]]);
    for (const url of [...before.pages.filter(isTheirs), ...routes.map(({ address }) => new URL(address, from?.address ?? start).href)]) if (chosen.size < STUDIED && !chosen.has(pageOf(url))) chosen.set(pageOf(url), url);
    const listed = !partly && addresses.length <= MOST_ADDRESSES && before.listed && new Set(before.listed.map(pageOf));
    const isText = (address: string) => kindOf(new URL(address).pathname) === "post";
    const added = listed ? [...new Map(addresses.filter((one) => one.length <= LONGEST_ADDRESS && isTheirs(one) && !listed.has(pageOf(one)) && !chosen.has(pageOf(one)) && !isAside(new URL(one).pathname) && mayRead(one)).map((one) => [pageOf(one), one])).values()] : [];
    // Texts first: what they write about is what a comparison looks for.
    const fresh = added.sort((a, b) => Number(isText(b)) - Number(isText(a))).slice(0, NEW_PAGES);
    for (const url of [...[...chosen.values()].slice(1), ...fresh]) {
      if (!mayRead(url)) {
        closed.push(url);
        continue;
      }
      const got = await visit(url, context, { mayFollow: mayRead });
      await add("firm_page", url, got, { ...factsOf(got, host), ...(fresh.includes(url) && { isNew: true }) });
    }
    return async (tx) => {
      await store(tx);
      for (const address of closed) await refused(address)(tx);
    };
  },
};
