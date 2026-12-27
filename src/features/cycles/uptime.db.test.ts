import { asc, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { providerCall, providerError, run, site, siteOutage, websiteTurn } from "@/platform/db/schema";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { alertsOf } from "./alerts";
import { watchUptime } from "./uptime";

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
const HOST = "wzor.example";
// Without a second measurement nothing is compared.
const DEPS = { compare: async () => ({ state: "unread" as const }) };
const website = siteAt(HOST)!;
beforeEach(async () => {
  data.control({ reset: true });
  for (const table of [providerError, site, websiteTurn]) await db.delete(table);
});
afterEach(() => {
  delete website.dead;
  delete website.refuses;
  delete website.challenge;
  delete website.pages["/"].status;
});
afterAll(async () => {
  await data.close();
  await db.delete(site);
  await db.$client.end();
});

const START = new Date("2026-12-01T10:00:00Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
async function watched(values: Parameters<typeof newSite>[1] = {}, isMeasured = true) {
  const { id } = await newSite(HOST, { confirmedAt: START, ...values });
  if (isMeasured) await db.insert(run).values({ siteId: id, kind: "point_zero", status: "done", createdAt: at(-60), finishedAt: at(-30) });
  return id;
}
const outages = (siteId: string) => db.select({ agent: siteOutage.agent, since: siteOutage.since, confirmedAt: siteOutage.confirmedAt, until: siteOutage.until, status: siteOutage.status, problem: siteOutage.problem, second: siteOutage.second }).from(siteOutage).where(eq(siteOutage.siteId, siteId)).orderBy(asc(siteOutage.since), asc(siteOutage.agent));
const codes = async (siteId: string, now: Date) => (await alertsOf(siteId, DEPS, now)).map(({ code }) => code);
const paid = (siteId: string) => db.$count(providerCall, eq(providerCall.siteId, siteId));

describe("[F8.1] [F9.8] the home page is visited as a browser and as a bot", () => {
  it("and an answer stores when it came and how long it took, for a site with a point zero only", async () => {
    const id = await watched();
    await watchUptime(START);
    const [{ probedAt, probeMs }] = await db.select().from(site).where(eq(site.id, id));
    expect(probedAt).toEqual(START);
    expect(probeMs).toBeGreaterThanOrEqual(0);
    expect(await outages(id)).toEqual([]);
    await db.delete(run);
    await watchUptime(at(5));
    expect((await db.select().from(site).where(eq(site.id, id)))[0].probedAt).toEqual(START);
  });

  it("one failure raises nothing, two raise one alert, and the next answer closes it", async () => {
    const id = await watched();
    website.pages["/"].status = 503;
    await watchUptime(START);
    expect(await outages(id)).toMatchObject([{ agent: "browser", since: START, confirmedAt: null, until: null, status: 503 }]);
    expect(await codes(id, START)).toEqual([]);
    // The worker started again a moment later: that is the same failure.
    await watchUptime(at(1));
    expect(await codes(id, at(1))).toEqual([]);
    await watchUptime(at(5));
    await watchUptime(at(10));
    expect(await outages(id)).toMatchObject([{ agent: "browser", since: START, confirmedAt: at(5), until: null }]);
    expect(await alertsOf(id, DEPS, at(10))).toMatchObject([{ code: "outage", since: START, raisedAt: at(5), values: { status: 503, second: "none" } }]);
    delete website.pages["/"].status;
    await watchUptime(at(15));
    expect(await outages(id)).toMatchObject([{ until: at(15) }]);
    expect(await codes(id, at(15))).toEqual([]);
    // Off by default, so nothing was paid for.
    expect(await paid(id)).toBe(0);
  });

  it("a short failure raises nothing, and neither do two with a day between them in which no worker ran", async () => {
    const id = await watched();
    website.dead = true;
    await watchUptime(START);
    delete website.dead;
    await watchUptime(at(5));
    website.dead = true;
    await watchUptime(at(10));
    const day = 24 * 60;
    await watchUptime(at(day));
    expect(await codes(id, at(day))).toEqual([]);
    expect(await outages(id)).toMatchObject([{ since: START, confirmedAt: null, until: at(5) }, { since: at(day), confirmedAt: null, until: null, problem: "website_unreachable" }]);
    await watchUptime(at(day + 5));
    expect(await codes(id, at(day + 5))).toEqual(["outage"]);
  });

  it("a bot that is turned away while a browser gets in is an alert of its own", async () => {
    const id = await watched();
    website.refuses = /GPTBot.*EcholotMonitor/;
    await watchUptime(START);
    await watchUptime(at(5));
    expect(await outages(id)).toMatchObject([{ agent: "bot", confirmedAt: at(5), problem: "reader_refused" }]);
    expect(await alertsOf(id, DEPS, at(5))).toMatchObject([{ code: "bots_refused", values: { from: "visit" } }]);
    // When nobody gets in there is one alert, not two.
    website.dead = true;
    await watchUptime(at(10));
    await watchUptime(at(15));
    expect(await codes(id, at(15))).toEqual(["outage"]);
  });

  it("[U.2] a website that only turns our reader away is not down, and a failure after that starts its own count", async () => {
    const id = await watched();
    const refusals: (() => void)[] = [() => void (website.challenge = true), () => void ((website.challenge = undefined), (website.pages["/"].status = 403))];
    for (const [i, refuse] of refusals.entries()) {
      refuse();
      await watchUptime(at(i * 10));
      await watchUptime(at(i * 10 + 5));
    }
    expect(await outages(id)).toMatchObject([{ agent: "browser", since: START, confirmedAt: null, until: null, problem: "reader_refused" }]);
    website.pages["/"].status = 503;
    await watchUptime(at(20));
    expect(await codes(id, at(20))).toEqual([]);
    await watchUptime(at(25));
    expect(await alertsOf(id, DEPS, at(25))).toMatchObject([{ code: "outage", since: at(20) }]);
    website.pages["/"].status = 403;
    await watchUptime(at(30));
    expect(await codes(id, at(30))).toEqual([]);
    expect(await outages(id)).toMatchObject([{ until: at(20) }, { since: at(20), until: at(30) }, { since: at(30), confirmedAt: null, until: null }]);
  });

  it("a website that comes and goes is asked about from a second place once a day", async () => {
    const id = await watched({ measureSince: START });
    const day = 24 * 60;
    for (const from of [0, 15, day + 15]) {
      website.pages["/"].status = 500;
      await watchUptime(at(from));
      await watchUptime(at(from + 5));
      delete website.pages["/"].status;
      await watchUptime(at(from + 10));
    }
    expect((await outages(id)).map(({ confirmedAt, second }) => [!!confirmedAt, second])).toEqual([[true, "blocked"], [true, null], [true, "blocked"]]);
    expect(await paid(id)).toBe(2);
  });

  it("a second place is asked once in an outage, only while the rhythm is on and paid readings are not stopped", async () => {
    const outage = async (values: Parameters<typeof newSite>[1]) => {
      const id = await watched(values);
      website.pages["/"].status = 500;
      for (const minutes of [0, 5, 10, 15]) await watchUptime(at(minutes));
      delete website.pages["/"].status;
      const seen = { second: (await outages(id))[0].second, paid: await paid(id) };
      await db.delete(site);
      return seen;
    };
    expect(await outage({ measureSince: null })).toEqual({ second: null, paid: 0 });
    expect(await outage({ measureSince: START, autoPausedAt: START })).toEqual({ second: null, paid: 0 });
    expect(await outage({ measureSince: START })).toEqual({ second: "blocked", paid: 1 });
  });

  it("one website that is down keeps nobody from watching the others", async () => {
    const id = await watched();
    const { id: other } = await newSite("zakaz.example", { confirmedAt: START });
    await db.insert(run).values({ siteId: other, kind: "point_zero", status: "partial", finishedAt: START });
    website.dead = true;
    await watchUptime(START);
    expect([(await outages(id)).length, (await outages(other)).length]).toEqual([1, 0]);
    expect((await db.select().from(site).where(eq(site.id, other)))[0].probedAt).toEqual(START);
  });
});
