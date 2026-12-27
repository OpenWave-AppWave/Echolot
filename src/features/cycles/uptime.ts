import { and, eq, exists, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import { AGENTS, factsOf, PAGE_BYTES, REFUSALS } from "@/features/site-audit/server";
import { db, withoutQueryValues } from "@/platform/db/client";
import { run, site, siteOutage } from "@/platform/db/schema";
import { readWebsite, WebsiteError } from "@/platform/net/read-website";
import { takeTurn } from "@/platform/net/turn";
import { askNow, OF_THE_WEBSITE, readVisit } from "@/platform/providers/dataforseo";
import { StepError } from "@/platform/runs/steps";

const AT_ONCE = 4;
const MINUTE = 60_000;
/** Two visits closer than this are one failure: the job runs again right after a restart. */
const APART_MS = 4 * MINUTE;
/** After a longer pause nobody knows what was in between, so counting starts anew. */
const PAUSE_MS = 15 * MINUTE;
/** A place that opens and closes all day is asked about from elsewhere once in so long. */
const SECOND_MS = 24 * 60 * MINUTE;
/** The website answers, but not to us. */
export const NOT_LET_IN = "reader_refused";
/** The logs leave out what bears this name. */
const NAMES = { browser: AGENTS.browser, bot: `${AGENTS.GPTBot} EcholotMonitor` };
/** The website answered, only with something no page is. */
const STILL_ANSWERED: string[] = ["website_too_large", "website_unreadable"];

type Agent = keyof typeof NAMES;
type Watched = { id: string; displayUrl: string; host: string; language: string | null; probedAt: Date | null };
type Seen = { isUp: boolean; ms: number | null; status: number | null; problem: string | null };

/** Visits the home page of every site that has a point zero, as a browser and as a bot, and opens or ends its outages. */
export async function watchUptime(now = new Date()): Promise<void> {
  const zero = db.select().from(run).where(and(eq(run.siteId, site.id), eq(run.kind, "point_zero"), inArray(run.status, ["done", "partial"])));
  const waiting = (await db.select({ id: site.id, displayUrl: site.displayUrl, host: site.host, language: site.language, probedAt: site.probedAt }).from(site).where(exists(zero))).values();
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const one of waiting)
      try {
        await withoutQueryValues(watch(one, now));
      } catch (error) {
        // One site keeps nobody from watching the others.
        console.error(`home page not watched: ${error instanceof Error ? error.name : "error"}`);
      }
  }));
}

async function watch(one: Watched, now: Date) {
  const seen = await open(one, "browser");
  await db.update(site).set({ probedAt: now, probeMs: seen.isUp && seen.ms !== null ? Math.round(seen.ms) : null }).where(eq(site.id, one.id));
  await judge(one, "browser", seen, now);
  // A website that lets nobody in says nothing about bots.
  if (seen.isUp) await judge(one, "bot", await open(one, "bot"), now);
}

async function open({ displayUrl, host }: Watched, agent: Agent): Promise<Seen> {
  const from = performance.now();
  let waited = 0;
  // Our own waiting for the turn is not the time of the website.
  const turn = async (name: string, signal?: AbortSignal) => {
    const start = performance.now();
    await takeTurn(name, signal);
    waited += performance.now() - start;
  };
  try {
    const answer = await readWebsite(displayUrl, { turn, userAgent: NAMES[agent], maxBytes: PAGE_BYTES });
    const ms = performance.now() - from - waited;
    const { challenge } = factsOf({ answer }, host);
    return { isUp: answer.status < 400 && !challenge, ms, status: answer.status, problem: challenge || REFUSALS.includes(answer.status) ? NOT_LET_IN : null };
  } catch (error) {
    if (!(error instanceof WebsiteError)) throw error;
    return { isUp: STILL_ANSWERED.includes(error.code), ms: null, status: null, problem: error.code };
  }
}

/** One failure opens an outage, the second in a row confirms it, and the first answer ends it. A browser that is not let in proves no outage: its row is never confirmed, and says since when nobody can tell. */
async function judge(one: Watched, agent: Agent, { isUp, status, problem }: Seen, now: Date) {
  const current = and(eq(siteOutage.siteId, one.id), eq(siteOutage.agent, agent), isNull(siteOutage.until));
  if (isUp) return void (await db.update(siteOutage).set({ until: now }).where(current));
  const [open] = await db.select().from(siteOutage).where(current);
  const isUnknown = agent === "browser" && problem === NOT_LET_IN;
  // From down to turned away, or back: the one ends and the other begins.
  const isOther = !!open && agent === "browser" && (open.problem === NOT_LET_IN) !== isUnknown;
  if (isOther) await db.update(siteOutage).set({ until: now }).where(current);
  const outage = isOther ? null : open;
  if (!outage) return void (await db.insert(siteOutage).values({ siteId: one.id, agent, since: now, status, problem }).onConflictDoNothing());
  if (isUnknown || outage.confirmedAt || now.getTime() - outage.since.getTime() < APART_MS) return;
  if (!one.probedAt || now.getTime() - one.probedAt.getTime() > PAUSE_MS) return void (await db.update(siteOutage).set({ since: now, status, problem }).where(and(current, isNull(siteOutage.confirmedAt))));
  const confirmed = await db.update(siteOutage).set({ confirmedAt: now, status, problem }).where(and(current, isNull(siteOutage.confirmedAt))).returning({ id: siteOutage.id });
  if (confirmed.length) await lookFromElsewhere(one, agent, confirmed[0].id, now);
}

/** One paid visit from another place, once in an outage and once a day at most, and only while an admin lets the app measure by itself. */
async function lookFromElsewhere({ id: siteId, displayUrl, language }: Watched, agent: Agent, outageId: string, now: Date) {
  // Asked again: somebody may have switched it off meanwhile.
  const [about] = await db.select({ since: site.measureSince, pausedAt: site.autoPausedAt }).from(site).where(eq(site.id, siteId));
  if (!about?.since || about.pausedAt) return;
  if (await db.$count(siteOutage, and(eq(siteOutage.siteId, siteId), eq(siteOutage.agent, agent), isNotNull(siteOutage.second), gt(siteOutage.confirmedAt, new Date(now.getTime() - SECOND_MS))))) return;
  let second: typeof siteOutage.$inferInsert.second;
  try {
    await takeTurn(new URL(displayUrl).hostname);
    second = readVisit(await askNow({ endpoint: "page_visit", params: { url: displayUrl, enable_javascript: false, accept_language: language ?? "en", custom_user_agent: NAMES[agent] }, rhythm: "always_new", repeat: 1 }, { siteId }));
  } catch (error) {
    // A trouble of the provider says nothing about the website: the outage was seen from one place.
    if (!(error instanceof StepError)) throw error;
    if (!OF_THE_WEBSITE.includes(error.code)) return;
    second = "blocked";
  }
  await db.update(siteOutage).set({ second }).where(eq(siteOutage.id, outageId));
}
