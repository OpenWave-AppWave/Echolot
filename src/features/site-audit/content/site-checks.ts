import type { UnderstandingCode } from "../codes";
import { type Each, isAllRead, type ReadPage, type Say } from "./checks";
import type { Content } from "./material";

// Checks of stage 4 that look at the website as a whole: its links, its titles, and the pages it should have.

export const ABOUT = /(?:^|[/\s-])(?:o-?nas|o-?mnie|o-?firmie|about(?:-?us)?|zespol|zespół|team|kim-jestesmy)(?:$|[/\s.?#-])/i;
export const CONTACT = /(?:^|[/\s-])(?:kontakt|contact(?:-?us)?)(?:$|[/\s.?#-])/i;
/** Two pages of one service in two places: the same text but for a few words. */
const TWINS = 0.9;
const SHOWN = 20;

/** Only a walk that ran out of addresses saw everything. */
export const ranOut = ({ stopped }: { stopped: string | null }) => stopped === "empty_queue";

export function siteChecks(m: Content, read: ReadPage[], say: Say<UnderstandingCode>, each: Each) {
  each("hidden_text", "medium", read, ({ reading: { outOfSight } }) => (outOfSight.count ? outOfSight.examples : null), "maybe");
  const twins = read.flatMap((one, i) => read.slice(i + 1).filter((other) => one.kind === "offer" && other.kind === "offer" && alike(one.reading.shape, other.reading.shape) >= TWINS).map((other) => [one.address, other.address]));
  say("pages_by_city", twins.length ? "maybe" : isAllRead(m) ? "good" : "unknown", "medium", { routes: [...new Set(twins.flat())], details: twins.length ? { found: twins.map((pair) => pair.join(" = ")).slice(0, SHOWN) } : {} });

  const crawl = m.crawl?.facts;
  // A walk that robots.txt stopped, or that met no page, says nothing of the rest.
  const done = crawl && crawl.status === "no_errors" && crawl.read > 0 ? crawl : null;
  const from = { rawId: m.crawl?.rawId ?? null };
  // Only a walk that ran out of addresses saw everything: anything else found is true, and nothing found says nothing.
  const isDone = !!crawl && ranOut(crawl);
  say("broken_links", !done ? "unknown" : done.brokenLinks ? "wrong" : done.linksPartly || !isDone ? "unknown" : "good", "medium", { ...from, routes: done?.broken.map(({ to }) => to) ?? [], details: done?.brokenLinks ? { found: done.broken.map(({ to, status, from: pages }) => `${to} (${status}): ${pages.join(", ")}`).slice(0, SHOWN), count: done.brokenLinks } : {} });
  // Links that a script writes are not seen by the walk, and then every page looks forgotten.
  const isWhole = done && isDone && m.sitemap && m.sitemap.total > 0 && !m.sitemap.partly && read.some(({ kind, reading }) => kind === "home" && reading.links.length > 0);
  say("orphan_pages", !isWhole ? "unknown" : done.orphanPages ? "wrong" : "good", "medium", { ...from, routes: isWhole ? done.orphans : [], details: isWhole && done.orphanPages ? { count: done.orphanPages } : {} });
  say("titles_repeated", !done ? "unknown" : done.repeatedTitles ? "wrong" : isDone ? "good" : "unknown", "medium", { ...from, routes: done?.titles.flatMap(({ pages }) => pages) ?? [], details: done?.repeatedTitles ? { found: done.titles.map(({ title, count }) => `${title} (${count})`).slice(0, SHOWN) } : {} });
  each("links_say_nothing", "cheap", read, ({ reading: { emptyLinks } }) => (emptyLinks.count ? emptyLinks.examples : null), "note");

  const links = read.flatMap(({ reading }) => reading.links);
  const has = (pattern: RegExp, kind?: string) => m.pages.some((page) => page.kind === kind) || links.some(({ address, text }) => pattern.test(address) || pattern.test(text));
  const missing = [...(has(ABOUT, "about") || m.sitemap?.about ? [] : ["about"]), ...(has(CONTACT) || m.sitemap?.contact || read.some(({ reading }) => reading.contacts.length) ? [] : ["contact"])];
  // A list of links that was cut short may hold the very one that is looked for.
  const isAll = !!m.sitemap && !m.sitemap.partly && read.length === m.pages.length && !read.some(({ reading }) => reading.cut || reading.links.length >= 100);
  say("about_contact", !missing.length ? "good" : read.length ? (isAll ? "wrong" : "maybe") : "unknown", "medium", { details: missing.length ? { pagesMissing: missing } : {}, rawId: read[0]?.rawId ?? null });
  const posts = read.filter(({ kind }) => kind === "post");
  const unsigned = posts.map((page) => ({ page, lacks: [...(page.reading.authors.length || page.reading.data.article?.author ? [] : ["author"]), ...(page.reading.dates.length || page.reading.data.article?.date ? [] : ["date"])] })).filter(({ lacks }) => lacks.length);
  // Words that look like an author or a date may be one.
  const isPlain = unsigned.every(({ page: { reading }, lacks }) => lacks.every((one) => reading.written[one as "author" | "date"]));
  say("article_signed", unsigned.length ? (isPlain ? "maybe" : "wrong") : !isAllRead(m) ? "unknown" : posts.length ? "good" : "note", "medium", { routes: unsigned.map(({ page }) => page.address), rawId: unsigned[0]?.page.rawId ?? null, details: unsigned.length ? { lacks: [...new Set(unsigned.flatMap(({ lacks }) => lacks))] } : {} });
  each("meta_guidance", "cheap", read, ({ reading: { titleHas, descriptionHas } }) => {
    const notes = [...(titleHas && (titleHas.length < 30 || titleHas.length > 60) ? [`title: ${titleHas.length}`] : []), ...(descriptionHas && (descriptionHas.length < 70 || descriptionHas.length > 160) ? [`description: ${descriptionHas.length}`] : [])];
    return notes.length ? notes : null;
  }, "note");
}

/** How much two pages share, from 0 to 1, by fingerprints of their sentences. */
function alike(a: string[], b: string[]): number {
  if (a.length < 5 || b.length < 5) return 0;
  const other = new Set(b);
  return a.filter((one) => other.has(one)).length / Math.max(a.length, b.length);
}
