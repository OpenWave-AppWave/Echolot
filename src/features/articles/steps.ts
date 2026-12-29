import { and, asc, eq, isNotNull } from "drizzle-orm";
import { visibleText } from "@/lib/html";
import { isOwn, type Own, ownOf, pageOf } from "@/lib/own-address";
import { stems } from "@/lib/phrases";
import { accessOf, parseRobots, robotsState } from "@/lib/robots";
import { siteAddress } from "@/lib/site-address";
import { stands } from "@/lib/text";
import { db, type Tx } from "@/platform/db/client";
import { article, type ArticleSeen, type ArticleSource, page, run, site } from "@/platform/db/schema";
import { ROBOT_NAME, type WebsiteAnswer } from "@/platform/net/read-website";
import { readSitemap, visit } from "@/platform/net/visit-website";
import { recordSiteChange } from "@/platform/runs/events";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { hashOf, hasExperience, heldAgainst, isAnswered, isDueSource, type Text } from "./check";
import { dueVerdict, verdictOf } from "./judge";
import { type Article, articleNow, textOf } from "./load";
import type { FiguresOf, MaterialOf } from "./material";
import { readText, writeText } from "./write";

/** What other features know. The worker joins it. */
export type Joined = { materialOf: MaterialOf; figuresOf: FiguresOf; /** What a page says to machines. */ checksOf: (answer: WebsiteAnswer) => ArticleSeen["checks"] };
/** What a person asked for. A run without parameters is the daily look at what was approved and published. */
export type Asked = { article?: string; does?: "write" | "read" | "find" };

/** The articles this step works on, or a step with nothing to do. */
const asked = (does: Asked["does"]) => ({ parameters }: StepContext) => {
  const { article: id, does: wanted } = parameters as Asked;
  if (!id || wanted !== does) throw new StepError("skip", "not_asked");
  return [id];
};
const lock = async (tx: Tx, siteId: string, id: string): Promise<Article | undefined> => (await tx.select().from(article).where(and(eq(article.id, id), eq(article.siteId, siteId))).for("update"))[0];
/** Links worth offering to the writer: more of them would only be noise. */
const MOST_PAGES = 40;

const aboutOf = ({ own, about, material, known }: NonNullable<Awaited<ReturnType<typeof articleNow>>>) => ({
  material, asks: own.asks, sources: own.sources, pages: known.pages.slice(0, MOST_PAGES), brand: about.brand!, city: about.city, language: about.language ?? "pl",
});

/** What our own visit finds at the address of a source. Robots.txt of its website decides whether it is opened at all. */
async function lookAt(source: ArticleSource, context: StepContext): Promise<ArticleSource> {
  const at = new Date().toISOString();
  const host = siteAddress(source.url)?.host;
  const unread = { ...source, state: "unread" as const, at };
  if (!host) return unread;
  const robots = await visit(new URL("/robots.txt", source.url).href, context);
  const state = robotsState(robots.answer?.status ?? null, robots.answer?.text ?? "");
  if (state === "stops") return unread;
  const rules = parseRobots(state === "read" ? robots.answer!.text : "");
  const mayRead = (address: string) => {
    const url = URL.parse(address);
    return !!url && siteAddress(address)?.host === host && accessOf(rules, ROBOT_NAME, url.pathname + url.search).allowed;
  };
  if (!mayRead(source.url)) return unread;
  const { answer } = await visit(source.url, context, { mayFollow: mayRead });
  if (!answer || (answer.status !== 200 && answer.status !== 404 && answer.status !== 410)) return unread;
  return { ...source, state: answer.status === 200 && stands(source.quote, visibleText(answer.text)) ? "found" : "missing", at };
}

/** Before a text is written and before it is read, each of its sources is opened, unless that was done lately. */
const checkSources: StepDefinition = {
  key: "check_sources",
  units: ({ parameters }) => {
    const { article: id, does } = parameters as Asked;
    if (!id || (does !== "write" && does !== "read")) throw new StepError("skip", "not_asked");
    return [id];
  },
  async run(id, context) {
    const [own] = await db.select().from(article).where(and(eq(article.id, id), eq(article.siteId, context.siteId)));
    const looked = new Map<string, ArticleSource>();
    for (const one of own?.sources ?? []) if (isDueSource(one)) looked.set(one.id, await lookAt(one, context));
    return async (tx) => {
      const now = looked.size && (await lock(tx, context.siteId, id));
      // A source that was changed in the meantime is another one.
      if (now) await tx.update(article).set({ sources: now.sources.map((one) => { const seen = looked.get(one.id); return seen && seen.url === one.url && seen.quote === one.quote ? seen : one; }) }).where(eq(article.id, id));
    };
  },
};

const writeArticle = ({ materialOf }: Joined): StepDefinition => ({
  key: "write_article",
  needs: ["check_sources"],
  units: asked("write"),
  async run(id, { siteId, runStepId, signal }) {
    const now = await articleNow(siteId, id, materialOf);
    // Written already, or closed: one click gives one draft.
    if (!now || now.own.state !== "asking") return;
    if (!isAnswered(now.own.asks) || !hasExperience(now.own.asks)) throw new StepError("final", "article_not_answered");
    const text = await writeText(aboutOf(now), { siteId, runStepId, signal });
    if (!text.title || !text.body) throw new StepError("final", "article_empty");
    return async (tx) => {
      const own = await lock(tx, siteId, id);
      if (own?.state === "asking") await tx.update(article).set({ ...text, state: "draft", version: own.version + 1, changedAt: new Date(), changedById: null }).where(eq(article.id, id));
    };
  },
});

/** The model reads the text against its material: right after the writing, and later whenever a person asks. */
const readArticle = ({ materialOf }: Joined): StepDefinition => ({
  key: "read_article",
  needs: ["check_sources", "write_article"],
  units: checkSources.units,
  async run(id, { siteId, runStepId, signal }) {
    const now = await articleNow(siteId, id, materialOf);
    if (!now?.text || now.own.state === "closed" || now.own.state === "published") return;
    const of = hashOf(now.text, now.known);
    const claims = await readText(now.text, aboutOf(now), { siteId, runStepId, signal });
    // It says which text it read, so a text that changed meanwhile stays unread.
    return async (tx) => void (await tx.update(article).set({ reading: { of, at: new Date().toISOString(), claims } }).where(and(eq(article.id, id), eq(article.siteId, siteId))));
  },
});

const MOST_VISITED = 5;
/** Of a sitemap, the pages whose address shares words with the title, the most alike first. */
export function likely(addresses: string[], title: string): string[] {
  const words = new Set(stems(title).filter((one) => one.length > 3).map(ascii));
  const alike = (url: string) => new Set(stems(ascii(decoded(URL.parse(url)?.pathname ?? ""))).filter((one) => words.has(one))).size;
  return addresses.map((url) => ({ url, count: alike(url) })).filter(({ count }) => count >= Math.min(2, words.size) && count > 0).sort((a, b) => b.count - a.count || a.url.length - b.url.length).slice(0, MOST_VISITED).map(({ url }) => url);
}
const ascii = (text: string) => text.replaceAll("ł", "l").normalize("NFD").replace(/\p{M}/gu, "");
const decoded = (path: string) => { try { return decodeURIComponent(path); } catch { return path; } };

/** What our visit says of one address of our website. */
async function seeAt(url: string, text: Text, before: Article["onSite"], own: Own, { checksOf }: Pick<Joined, "checksOf">, context: StepContext): Promise<ArticleSeen> {
  const at = new Date().toISOString();
  const none = (outcome: ArticleSeen["outcome"]): ArticleSeen => ({ url, at, outcome, differs: [], checks: null });
  const { answer } = await visit(url, context, { mayFollow: (address) => isOwn(address, own) });
  if (!answer) return none("unread");
  if (answer.status !== 200) return none(answer.status === 404 || answer.status === 410 ? "missing" : "unread");
  const { isSame, differs } = heldAgainst(text, visibleText(answer.text), before);
  return isSame ? { url: answer.address, at, outcome: "found", differs: differs.slice(0, 20), checks: checksOf(answer) } : none("elsewhere");
}

/** Looks for approved texts on the website: at the address a person typed, or at pages of the sitemap. Then looks at published ones again when they are judged. */
const findArticles = (joined: Joined): StepDefinition => ({
  key: "find_articles",
  apart: true,
  async units({ siteId, parameters }) {
    const { article: id, does } = parameters as Asked;
    if (id && does !== "find") throw new StepError("skip", "not_asked");
    const rows = await db.select({ id: article.id }).from(article).where(and(eq(article.siteId, siteId), eq(article.state, "approved"), id ? eq(article.id, id) : undefined)).orderBy(asc(article.createdAt));
    if (!rows.length) throw new StepError("skip", "not_asked");
    return rows.map((one) => one.id);
  },
  async run(id, context) {
    const { siteId, runId } = context;
    const [[found], [about]] = await Promise.all([db.select().from(article).where(and(eq(article.id, id), eq(article.siteId, siteId))), db.select().from(site).where(eq(site.id, siteId))]);
    const text = found && textOf(found);
    if (!text || found.state !== "approved") return;
    const own = ownOf(about);
    const typed = found.typedUrl && isOwn(found.typedUrl, own) ? found.typedUrl : null;
    const listed = async () => {
      const robots = await visit(new URL("/robots.txt", about.displayUrl).href, context);
      const { addresses } = await readSitemap(robots, { start: about.displayUrl, host: about.host }, context, async () => {});
      return likely(addresses.filter((url) => isOwn(url, own)), text.title);
    };
    let seen: ArticleSeen | null = typed ? await seeAt(typed, text, found.onSite, own, joined, context) : null;
    // What a person typed is looked at first; a text that stands elsewhere is found there.
    if (seen?.outcome !== "found") for (const url of await listed()) {
      const one = await seeAt(url, text, found.onSite, own, joined, context);
      if (one.outcome !== "found") continue;
      seen = one;
      break;
    }
    if (!seen) return;
    return async (tx) => {
      const now = await lock(tx, siteId, id);
      if (now?.state !== "approved" || now.version !== found.version) return;
      // One that was corrected is there only when nothing of the old text is left: most of both is the same.
      if (seen.outcome !== "found" || (now.onSite && seen.differs.length > 0)) return void (await tx.update(article).set({ seen }).where(eq(article.id, id)));
      const url = new URL(seen.url);
      // A page of ours is kept as its path; one of a subdomain by its whole address.
      const address = url.host === new URL(about.displayUrl).host ? url.pathname + url.search : url.href;
      const [stored] = await tx.insert(page).values({ siteId, address, kind: "post" }).onConflictDoUpdate({ target: [page.siteId, page.address], set: { address } }).returning({ id: page.id });
      const at = new Date();
      await tx.update(article).set({ seen, state: "published", pageId: stored.id, publishedAt: at, onSite: { title: text.title, body: text.body } }).where(eq(article.id, id));
      // Planned, because a person approved it: what follows it is held against this day, and search engines hear of it the usual way.
      await recordSiteChange(tx, { siteId, pageId: stored.id, at, note: text.title, planned: true, markedAt: at, markedBy: now.approvedById }, runId);
    };
  },
});

/** One word after 28 and after 90 days, from what other features stored by then. */
const judgeArticles = (joined: Joined): StepDefinition => ({
  key: "judge_articles",
  needs: ["find_articles"],
  apart: true,
  async units({ siteId, runId, parameters }) {
    if ((parameters as Asked).article) throw new StepError("skip", "not_asked");
    const [{ createdAt }] = await db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId));
    const rows = await db.select().from(article).where(and(eq(article.siteId, siteId), eq(article.state, "published"), isNotNull(article.publishedAt))).orderBy(asc(article.publishedAt));
    // Those this run judged already are named again after a restart.
    const due = rows.filter(({ publishedAt, verdicts }) => dueVerdict(publishedAt!, verdicts.filter(({ at }) => at < createdAt.toISOString()), createdAt));
    if (!due.length) throw new StepError("skip", "not_asked");
    return due.map(({ id }) => id);
  },
  async run(id, context) {
    const { siteId } = context;
    const [[found], [about]] = await Promise.all([db.select().from(article).where(and(eq(article.id, id), eq(article.siteId, siteId))), db.select().from(site).where(eq(site.id, siteId))]);
    const text = found && textOf(found);
    const day = found?.publishedAt && dueVerdict(found.publishedAt, found.verdicts);
    if (!text || !day || !found.seen) return;
    const own = ownOf(about);
    const [{ figures, rival }, again] = await Promise.all([joined.figuresOf(siteId, { topicId: found.topicId, pageId: found.pageId, url: found.seen.url, since: found.publishedAt!, zone: about.timeZone }), seeAt(found.seen.url, text, null, own, joined, context)]);
    const other = rival && pageOf(rival) !== pageOf(found.seen.url) ? rival : null;
    return async (tx) => {
      const now = await lock(tx, siteId, id);
      if (now?.state !== "published" || !dueVerdict(now.publishedAt!, now.verdicts)) return;
      const at = new Date();
      await tx.update(article).set({ seen: { ...again, url: found.seen!.url }, verdicts: [...now.verdicts, { day, at: at.toISOString(), figures, ...verdictOf(day, figures, other, again.outcome) }] }).where(eq(article.id, id));
      // The queue of tasks reads the verdict.
      await tx.update(site).set({ correctedAt: at }).where(eq(site.id, siteId));
    };
  },
});

export const articleSteps = (joined: Joined): StepDefinition[] => [checkSources, writeArticle(joined), readArticle(joined), findArticles(joined), judgeArticles(joined)];
