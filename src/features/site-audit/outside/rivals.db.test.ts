import { gunzipSync } from "node:zlib";
import { and, eq, inArray, like } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { firm, providerCall, providerError, rawResponse, run, runStep, site, siteProbe, websiteTurn } from "@/platform/db/schema";
import { collectOrders } from "@/platform/providers/dataforseo";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { FILES, siteAt } from "@/test/websites/websites";
import { adsIn } from "./kept";
import { outsideSteps } from "./steps";

// The competitors as two comparisons read them, 30 days apart.

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  data.control({ reset: true });
  for (const table of [providerError, site, websiteTurn]) await db.delete(table);
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const steps = outsideSteps({ buyingPhrases: async () => [], typeHosts: async () => async () => {} }, []).filter(({ key }) => key === "snapshot_firms" || key === "read_firms");
type Rival = { name: string; host?: string; listingId?: string };
async function newFirm(rivals: Rival[], rivalsSince: Date | null = ago(40)) {
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: await newMember(), businessType: "local_service", city: "Kraków", locationCode: 2616, services: ["Naprawa ekspresu"], rivalsSince });
  const firms = await db.insert(firm).values(rivals.map((one) => ({ siteId, reason: "seen", ...one }))).returning();
  return { siteId, firms };
}
const RYWAL = { name: "Rywal", host: "rywal.example" };
type Kind = "trial" | "point_zero" | "cycle";
/** A run of these steps to its end: what it ordered comes back between two looks. */
async function go(runId: string, kind: Kind, only = steps) {
  const look = () => executeRun(runId, { [kind]: only }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
  for (let i = 0; i < 3; i++) {
    await look();
    await collectOrders();
  }
  await db.update(run).set({ status: "done", finishedAt: new Date() }).where(eq(run.id, runId));
  return new Map((await db.select().from(siteProbe).where(eq(siteProbe.runId, runId))).map((row) => [`${row.kind} ${row.address}`, row]));
}
async function measure(siteId: string, kind: Kind, days: number, only = steps) {
  const [{ id }] = await db.insert(run).values({ siteId, kind, createdAt: ago(days) }).returning();
  return { id, rows: await go(id, kind, only) };
}
/** What the step that compares leaves behind. */
const compared = (siteId: string, runId: string, firms: { id: string }[], days: number) =>
  db.insert(siteProbe).values([...firms.map(({ id }) => ({ siteId, runId, kind: "firm" as const, address: `changes ${id}`, firmId: id, facts: {}, at: ago(days) })), { siteId, runId, kind: "web" as const, address: "changes", facts: {}, at: ago(days) }]);
/** A month goes by. */
const later = () => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 30 * DAY });
afterEach(() => void vi.useRealTimers());
const sitemap = (host: string, paths: string[]) => `<!doctype html><urlset>${paths.map((path) => `<url><loc>https://${host}${path}</loc></url>`).join("")}</urlset>`;
const pagesIn = (rows: Awaited<ReturnType<typeof go>>) => [...rows.values()].filter(({ kind }) => kind === "firm_page").map(({ address, facts }) => `${(facts as { isNew?: true }).isNew ? "new " : ""}${new URL(address).pathname}`).sort();

describe("[J.3] the website of a competitor is read again to be compared", () => {
  const snapshot = steps.slice(0, 1);
  it("the same pages each time, up to five new ones with texts first, and a page that is gone makes room", async () => {
    const { siteId, firms } = await newFirm([RYWAL]);
    const zero = await measure(siteId, "point_zero", 60, snapshot);
    expect(pagesIn(zero.rows)).toEqual(["/", "/cennik", "/oferta"]);

    // A first text makes the studied pages whole; the others are new ones.
    FILES.set("rywal.example/blog/kamien", "<!doctype html><title>Jak usunąć kamień</title><h1>Jak usunąć kamień</h1>");
    FILES.set("rywal.example/blog/woda", "<!doctype html><title>Jaka woda do ekspresu</title>");
    // One of the new addresses is closed by robots.txt, one is the page of the offer in another spelling, and one is no whole address.
    FILES.set("rywal.example/sitemap.xml", sitemap("rywal.example", ["/", "/oferta/", "/cennik", "/cennik-nowy", "/a", "/b", "/c", "/d", "/e", "/blog/woda", "/blog/kamien", "/blog/zima"]).replace("</urlset>", "<url><loc>rywal.example/bez-protokolu</loc></url></urlset>"));
    const first = await measure(siteId, "cycle", 30, snapshot);
    expect(pagesIn(first.rows)).toEqual(["/", "/blog/woda", "/cennik", "/oferta", "new /a", "new /b", "new /blog/kamien", "new /blog/zima", "new /c"]);
    expect(first.rows.get("firm_page https://rywal.example/blog/kamien")).toMatchObject({ statusCode: 200, facts: { isNew: true, page: { title: "Jak usunąć kamień" } }, rawResponseId: expect.any(String) });

    // Held against the last comparison and not against point zero: only what came since is new.
    await compared(siteId, first.id, firms, 30);
    FILES.set("rywal.example/sitemap.xml", sitemap("rywal.example", ["/", "/oferta/", "/cennik", "/cennik-nowy", "/a", "/b", "/c", "/d", "/e", "/blog/woda", "/blog/kamien", "/blog/zima", "/f"]));
    const { pages } = siteAt("rywal.example")!;
    const { "/": home, "/oferta": offer } = pages;
    try {
      delete pages["/oferta"];
      const second = await measure(siteId, "cycle", 1, snapshot);
      expect(pagesIn(second.rows).filter((path) => path.startsWith("new "))).toEqual(["new /f"]);
      expect(second.rows.get("firm_page https://rywal.example/oferta")).toMatchObject({ statusCode: 404 });
      await compared(siteId, second.id, firms, 1);
      // Nothing leads to it any more. The new pages were read once, and the other studied ones stay.
      pages["/"] = { ...home, links: {} };
      FILES.set("rywal.example/sitemap.xml", sitemap("rywal.example", ["/"]));
      expect(pagesIn((await measure(siteId, "cycle", 0, snapshot)).rows)).toEqual(["/", "/blog/woda", "/cennik"]);
    } finally {
      pages["/oferta"] = offer;
      pages["/"] = home;
    }
  }, 120_000);
  it("nothing is new without a whole list of addresses: no sitemap, or more than five thousand", async () => {
    const { siteId } = await newFirm([{ name: "Zieleń", host: "zielen.example" }]);
    const zero = await measure(siteId, "point_zero", 60, snapshot);
    expect(zero.rows.get("firm_file sitemap zielen.example")).toMatchObject({ statusCode: 404, facts: { total: 0, partly: true } });
    const many = Array.from({ length: 5001 }, (_, i) => `/dzial/${i}`);
    FILES.set("zielen.example/sitemap.xml", sitemap("zielen.example", many));
    const first = await measure(siteId, "cycle", 30, snapshot);
    expect(pagesIn(first.rows).filter((path) => path.startsWith("new "))).toEqual([]);
    expect(first.rows.get("firm_file sitemap zielen.example")!.facts).toMatchObject({ total: 5001, isCut: true, partly: false });
    expect((first.rows.get("firm_file sitemap zielen.example")!.facts as { first: string[] }).first).toHaveLength(5000);
  }, 120_000);
  it("a website that refuses is not read the second time either, and every visit waits for the turn of its website", async () => {
    const { siteId } = await newFirm([{ name: "Trzeci", host: "trzeci.example" }, RYWAL]);
    await measure(siteId, "point_zero", 60, snapshot);
    const { rows } = await measure(siteId, "cycle", 30, snapshot);
    expect([...rows.values()].filter(({ address, rawResponseId }) => address.includes("trzeci") && rawResponseId).map(({ address }) => address)).toEqual(["robots trzeci.example"]);
    expect(rows.get("firm_page https://trzeci.example/")).toMatchObject({ problem: "robots_refused" });
    // A turn of an invented website is shorter; how long one of a real website is has a test of its own.
    expect((await db.select({ host: websiteTurn.host }).from(websiteTurn)).map(({ host }) => host).sort()).toEqual(["rywal.example", "trzeci.example"]);
  }, 120_000);
  it("a redirect to a private address is not followed", async () => {
    const { siteId } = await newFirm([RYWAL]);
    const { pages } = siteAt("rywal.example")!;
    const { "/oferta": offer } = pages;
    try {
      pages["/oferta"] = { title: "", lines: [], to: "http://127.0.0.1/" };
      const { rows } = await measure(siteId, "point_zero", 0, snapshot);
      expect(rows.get("firm_page https://rywal.example/oferta")).toMatchObject({ problem: "robots_refused", rawResponseId: null, statusCode: null });
    } finally {
      pages["/oferta"] = offer;
    }
  }, 60_000);
});

const NEW = ["clean", "posts", "news"];
const boughtIn = (rows: Awaited<ReturnType<typeof go>>) => [...rows.keys()].filter((key) => NEW.includes(key.split(" ")[1])).sort();
const COMPARED = ["google_news", "business_updates"];

describe("[J.4] listing posts, press and links for a comparison", () => {
  it("are read of every firm, and no press of ours is bought; nobody's name is kept", async () => {
    const { siteId } = await newFirm([RYWAL, { name: "Bez Strony", listingId: "2000000000000000010" }]);
    await measure(siteId, "point_zero", 60, []);
    const { id, rows } = await measure(siteId, "cycle", 0);
    expect(boughtIn(rows)).toEqual(["firm clean rywal.example", "firm news 2000000000000000010", "firm news rywal.example", "firm posts 2000000000000000010", "firm posts rywal.example"]);
    expect(rows.get("firm posts rywal.example")!.facts).toMatchObject({ state: "found", isWhole: true, posts: [{ text: "Od stycznia przyjmujemy ekspresy także w soboty." }, {}] });
    // None at the provider is an empty reading, and no error.
    expect(rows.get("firm posts 2000000000000000010")).toMatchObject({ problem: null, facts: { state: "empty", posts: [] } });
    expect(rows.get("firm news rywal.example")!.facts).toMatchObject({ isWhole: true, articles: [{ host: "kronika-rzemiosla.example", title: "Rywal otwiera drugi punkt w Krakowie" }, { host: "gazeta-przyklad.example" }] });
    expect(await db.select({ parameters: providerCall.parameters }).from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.unit, "news rywal.example")))).toMatchObject([{ parameters: { keyword: '"Rywal"', depth: 10, search_param: "&tbs=qdr:m3" } }]);
    expect(await db.select({ status: runStep.status }).from(runStep).where(and(eq(runStep.runId, id), eq(runStep.key, "read_firms")))).toEqual([{ status: "done" }]);
    const [{ raw }] = await db.select({ raw: rawResponse.body }).from(rawResponse).innerJoin(providerCall, eq(providerCall.rawResponseId, rawResponse.id)).where(and(eq(providerCall.siteId, siteId), eq(providerCall.unit, "posts rywal.example")));
    const text = gunzipSync(raw!).toString();
    expect(text).toContain("w soboty");
    expect(text).not.toMatch(/Zofia|pictures\.example/);
  }, 120_000);
  it("[J.8] only clean links that pass their weight on are asked for and counted", async () => {
    const { siteId } = await newFirm([RYWAL], null);
    const { rows } = await measure(siteId, "point_zero", 0);
    expect(boughtIn(rows)).toEqual(["firm clean rywal.example"]);
    expect(rows.get("firm clean rywal.example")!.facts).toMatchObject({ domains: 3, isWhole: true, hosts: ["izba-przyklad.example", "portal-miasta.example", "blog-o-kawie.example"] });
    expect(JSON.stringify(rows.get("firm clean rywal.example")!.facts)).not.toContain("tanie-linki");
    expect(await db.select({ parameters: providerCall.parameters }).from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.unit, "clean rywal.example")))).toMatchObject([{ parameters: { backlinks_filters: ["dofollow", "=", true] } }]);
  }, 60_000);
  it.each([["nobody said yes", null, "cycle", 0], ["a trial", ago(40), "trial", 0], ["a cycle that is not due", ago(40), "cycle", 46]] as const)("nothing of it is bought: %s", async (_, since, kind, days) => {
    const { siteId } = await newFirm([RYWAL], since);
    await measure(siteId, "point_zero", 60, []);
    const [{ id }] = await db.insert(run).values({ siteId, kind, createdAt: ago(days) }).returning();
    expect(boughtIn(await go(id, kind))).toEqual([]);
    // The same run started again.
    await db.update(run).set({ status: "failed" }).where(eq(run.id, id));
    expect(boughtIn(await go(id, kind))).toEqual([]);
    expect(await db.$count(providerCall, and(eq(providerCall.siteId, siteId), inArray(providerCall.endpoint, COMPARED)))).toBe(0);
    expect(await db.$count(providerCall, and(eq(providerCall.siteId, siteId), like(providerCall.unit, "clean %")))).toBe(0);
  }, 60_000);
  it("a second run within the week pays for nothing again, and one a month later does", async () => {
    const { siteId } = await newFirm([RYWAL]);
    await measure(siteId, "point_zero", 60, []);
    const bought = () => db.$count(providerCall, and(eq(providerCall.siteId, siteId), inArray(providerCall.endpoint, [...COMPARED, "links_domains", "ads"])));
    await measure(siteId, "cycle", 0);
    const once = await bought();
    expect(once).toBe(5);
    expect(boughtIn((await measure(siteId, "cycle", 0)).rows)).toHaveLength(3);
    expect(await bought()).toBe(once);
    later();
    await measure(siteId, "cycle", 0);
    expect(await bought()).toBe(2 * once);
  }, 120_000);
  it("an account without the part about links, or without posts, says so and the run is done", async () => {
    const { siteId } = await newFirm([RYWAL]);
    await measure(siteId, "point_zero", 60, []);
    data.control({ code: { status: 40204, at: "task", cost: 0 }, of: "backlinks" });
    const { id, rows } = await measure(siteId, "cycle", 0);
    expect(rows.get("firm clean rywal.example")).toMatchObject({ problem: "module_inactive", rawResponseId: null });
    expect(rows.get("firm news rywal.example")).toMatchObject({ problem: null });
    data.control({ reset: true });
    later();
    data.control({ code: { status: 40204, at: "task", cost: 0 }, of: "my_business_updates" });
    const next = await measure(siteId, "cycle", 0);
    expect(next.rows.get("firm posts rywal.example")).toMatchObject({ problem: "module_inactive" });
    expect(await db.select({ status: runStep.status }).from(runStep).where(and(inArray(runStep.runId, [id, next.id]), eq(runStep.key, "read_firms")))).toEqual([{ status: "done" }, { status: "done" }]);
  }, 120_000);
  it("advertisements stored before the last 30 days were counted are read again from their answer", async () => {
    const { siteId } = await newFirm([RYWAL], null);
    const { rows } = await measure(siteId, "cycle", 0);
    const { facts, callId } = rows.get("firm ads rywal.example")!;
    expect(facts).toMatchObject({ count: 2, first: "2025-03-10" });
    expect(await adsIn({ facts: { count: 2, isWhole: true, last: "2026-12-22" }, callId })).toMatchObject({ count: 2, recent: facts.recent, first: "2025-03-10" });
    expect(await adsIn({ facts: { count: 2 }, callId: null })).toBeNull();
  }, 60_000);
});
