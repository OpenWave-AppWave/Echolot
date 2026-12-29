import { and, eq, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { EMPTY_WORDS, problemOf, visibleText } from "@/lib/html";
import { isOwn, type Own, ownOf } from "@/lib/own-address";
import { names } from "@/lib/phrases";
import { accessOf, parseRobots, robotsState } from "@/lib/robots";
import { siteAddress } from "@/lib/site-address";
import { stands, wordCount } from "@/lib/text";
import { db } from "@/platform/db/client";
import { rivalChanges } from "@/platform/db/rivals";
import { firm, place, type PlaceReasonCode, type PlaceSeen, run, site, siteLookalike } from "@/platform/db/schema";
import { ROBOT_NAME } from "@/platform/net/read-website";
import { visit } from "@/platform/net/visit-website";
import { planRun } from "@/platform/runs/start-run";
import { type StepContext, type StepDefinition, StepError } from "@/platform/runs/steps";
import { kept, type Material, pagesToSee, placesIn } from "./reasons";
import { after, linksToUs } from "./verdict";

/** What other features know. The worker joins it. Null: this run did not ask, or got no answer. */
export type Joined = {
  citedIn: (siteId: string, runId: string) => Promise<{ cited: Material["cited"]; asked: number; at: string | null }>;
  linksOf: (siteId: string, runId: string) => Promise<{ [Part in "rivals" | "mentions" | "broken"]: { rows: NonNullable<Material[Part]>; at: string } | null }>;
};

const DAY = 86_400_000;
/** An article older than this is no reason to write to its author. */
const PRESS_DAYS = 180;
/** Websites that link to competitors can be a thousand; more than these nobody will ever reach. */
const MOST_OF_RIVALS = 100;

/** Gathers from the finished measurement every website where the firm should be. What a person already did with one stays. */
export const collectPlaces = (needs: string[], { citedIn, linksOf }: Joined): StepDefinition => ({
  key: "collect_places",
  needs,
  units: () => ["places"],
  async run(_, { siteId, runId }) {
    const [[about], firms, lookalikes, answers, links, changes] = await Promise.all([
      db.select().from(site).where(eq(site.id, siteId)),
      db.select({ host: firm.host, alsoHosts: firm.alsoHosts }).from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))),
      db.select({ host: siteLookalike.value }).from(siteLookalike).where(and(eq(siteLookalike.siteId, siteId), eq(siteLookalike.kind, "host"))),
      citedIn(siteId, runId),
      linksOf(siteId, runId),
      rivalChanges(siteId, new Date(Date.now() - PRESS_DAYS * DAY), new Date()),
    ]);
    const press = changes.flatMap(({ kind, url, after: title, firmIds, at, to }) => {
      const host = kind === "article" && url ? siteAddress(url)?.host : null;
      return host && firmIds.length > 1 ? [{ host, url: url!, title: typeof title === "string" ? title : null, firms: firmIds.length, at: at ?? to }] : [];
    });
    const found = placesIn({
      own: ownOf(about),
      notPlaces: [...firms.flatMap(({ host, alsoHosts }) => [...(host ? [host] : []), ...alsoHosts]), ...lookalikes.map(({ host }) => host)],
      cited: answers.cited, asked: answers.asked, citedAt: answers.at,
      // The newest article of each website is enough.
      press: [...new Map(press.toSorted((a, b) => (a.at < b.at ? -1 : 1)).map((one) => [one.host, one])).values()],
      rivals: links.rivals?.rows.toSorted((a, b) => b.firms - a.firms).slice(0, MOST_OF_RIVALS) ?? null, rivalsAt: links.rivals?.at ?? null,
      mentions: links.mentions?.rows ?? null, mentionsAt: links.mentions?.at ?? null,
      broken: links.broken?.rows ?? null, brokenAt: links.broken?.at ?? null,
    });
    const silent = ([["cited", answers.at], ["rivals", links.rivals], ["mention", links.mentions], ["dead", links.broken]] as const).flatMap(([code, said]): PlaceReasonCode[] => (said ? [] : [code]));
    return async (tx) => {
      const before = await tx.select().from(place).where(eq(place.siteId, siteId)).for("update");
      const next = new Map(before.map((one) => [one.host, kept(one.reasons, found.get(one.host) ?? [], silent)]));
      const fresh = [...found].filter(([host]) => !next.has(host)).map(([host, reasons]) => ({ siteId, host, reasons }));
      if (fresh.length) await tx.insert(place).values(fresh);
      const gone = before.filter((one) => !next.get(one.host)!.length && one.state === "todo" && !one.isPaid && !one.draft && !one.note && !one.pageUrl);
      if (gone.length) await tx.delete(place).where(inArray(place.id, gone.map(({ id }) => id)));
      for (const one of before) if (!gone.includes(one)) await tx.update(place).set({ reasons: next.get(one.host)! }).where(eq(place.id, one.id));
      // The pages themselves are looked at right after, for free.
      await planRun(tx, siteId, "links", new Date());
    };
  },
});

/** A page is looked at again after so many days. The look is weekly, and starts at an hour of a day. */
const AGAIN_DAYS = 6;
/** Places in one look, a second apart on each website. */
const MOST_LOOKED = 150;
type Parameters = { place?: string };

/** What our own visit says of one page. Robots.txt of its website decides whether it is opened at all. */
async function see(url: string, { own, brands }: { own: Own; brands: string[] }, context: StepContext): Promise<PlaceSeen> {
  const host = siteAddress(url)?.host;
  if (!host) return { url, outcome: "unread", why: "website_address_refused" };
  const robots = await visit(new URL("/robots.txt", url).href, context);
  const state = robotsState(robots.answer?.status ?? null, robots.answer?.text ?? "");
  if (state === "stops") return { url, outcome: "unread", why: robots.error?.code ?? "robots_refused" };
  const rules = parseRobots(state === "read" ? robots.answer!.text : "");
  const mayRead = (address: string) => {
    const at = URL.parse(address);
    return !!at && siteAddress(address)?.host === host && accessOf(rules, ROBOT_NAME, at.pathname + at.search).allowed;
  };
  if (!mayRead(url)) return { url, outcome: "unread", why: "robots_refused" };
  const { answer, error } = await visit(url, context, { mayFollow: mayRead });
  if (!answer) return { url, outcome: "unread", why: error.code };
  const text = visibleText(answer.text);
  const problem = problemOf(answer.status, text, wordCount(text));
  if (problem === "page_not_found") return { url, outcome: "missing" };
  if (problem) return { url, outcome: "unread", why: problem };
  const found = linksToUs(answer.text, answer.address, own);
  for (const { to, kinds } of found.slice(0, 1)) {
    // Our own page, so its status is what a reader of that website meets.
    const ours = await visit(to, context);
    const isDead = [404, 410].includes(ours.answer?.status ?? 0);
    const other = isDead ? found.find((one) => one.to !== to) : null;
    if (!isDead) return { url, outcome: "link", to, kinds };
    if (other && ![404, 410].includes((await visit(other.to, context)).answer?.status ?? 0)) return { url, outcome: "link", ...other };
    return { url, outcome: "dead_link", to, kinds };
  }
  // Without JavaScript this page shows nothing, so nothing can be said about its links.
  if (wordCount(text) < EMPTY_WORDS) return { url, outcome: "unread", why: "needs_javascript" };
  return { url, outcome: "no_link", names: names(text, brands) === "sure" || own.some(({ host: ours }) => stands(ours, text)) };
}

/** The weekly look at the pages: is there a link, where does it lead and what kind is it. Only this says "there is a link" and "the link is gone". */
export const checkPlaces: StepDefinition = {
  key: "check_places",
  atOnce: 5,
  apart: true,
  async units({ siteId, runId, parameters }) {
    const [{ createdAt }] = await db.select({ createdAt: run.createdAt }).from(run).where(eq(run.id, runId));
    const { place: only } = parameters as Parameters;
    const before = new Date(createdAt.getTime() - AGAIN_DAYS * DAY).toISOString();
    // By when the run was made, so that a restart finds the same ones.
    const isDue = or(isNull(place.checked), lt(sql`${place.checked}->>'at'`, before), gte(sql`${place.checked}->>'at'`, createdAt.toISOString()));
    const rows = await db.select().from(place).where(and(eq(place.siteId, siteId), only ? eq(place.id, only) : isDue));
    const found = rows.filter((one) => pagesToSee(one).length > 0 && (only || one.state !== "dropped"));
    if (!found.length) throw new StepError("skip", "no_places");
    const isOpen = ({ state }: (typeof rows)[number]) => Number(state === "todo");
    return found.sort((a, b) => isOpen(a) - isOpen(b) || a.host.localeCompare(b.host)).slice(0, MOST_LOOKED).map(({ id }) => id);
  },
  async run(id, context) {
    const [[found], [about]] = await Promise.all([db.select().from(place).where(and(eq(place.id, id), eq(place.siteId, context.siteId))), db.select().from(site).where(eq(site.id, context.siteId))]);
    if (!found) return;
    const us = { own: ownOf(about), brands: [about.brand!, ...about.brandVariants] };
    const pages: PlaceSeen[] = [];
    for (const url of pagesToSee(found)) pages.push(isOwn(url, us.own) ? { url, outcome: "unread", why: "website_address_refused" } : await see(url, us, context));
    return async (tx) => {
      // A person may have said something in the meantime; that stands, and the look is added to it.
      const [now] = await tx.select().from(place).where(eq(place.id, id)).for("update");
      if (!now) return;
      const at = new Date();
      const next = after(now, pages, at);
      await tx.update(place).set({ checked: { at: at.toISOString(), pages }, missedAt: next.missedAt, ...(next.state !== now.state && { state: next.state, dropReason: null, changedById: null, changedAt: at }) }).where(eq(place.id, id));
    };
  },
};
