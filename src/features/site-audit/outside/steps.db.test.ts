import { gunzipSync } from "node:zlib";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { answer, answerSource, bingPage, bingSource, fact, finding, firm, modelCall, page, providerCall, providerError, question, questionSet, rawResponse, run, runStep, site, siteProbe, sourceDomain, websiteTurn } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import type { StepDefinition } from "@/platform/runs/steps";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { asked, newMember, newSite } from "@/test/sites";
import { siteAt } from "@/test/websites/websites";
import { auditSteps } from "../steps";
import { judgeAgain, judgeOutside } from "./judge";
import { linkRows, linksNow } from "./link-rows";
import { outsideNow } from "./stage";
import { monthBefore, outsideSteps } from "./steps";

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
beforeEach(async () => {
  chosen = PHRASES;
  data.control({ reset: true });
  for (const table of [providerError, site, websiteTurn, sourceDomain]) await db.delete(table);
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});

const PHRASES = ["naprawa ekspresu", "naprawa ekspresu kraków", "przegląd ekspresu", "wynajem ekspresów"];
type Cited = { url: string; title?: string | null };
/** A confirmed firm with its competitors, and a run whose answers cite these addresses. */
async function started(host: string, { rivals = ["rywal.example", "trzeci.example", "cisza.example"], cited = [] as Cited[], answeredAt = undefined as Date | undefined } = {}) {
  const by = await newMember();
  const { brand, services } = siteAt(host)!.profile as { brand: string; services: string[] };
  const { id: siteId } = await newSite(host, { brand, confirmedAt: new Date(), confirmedBy: by, businessType: "local_service", city: "Kraków", locationCode: 2616, services });
  await db.insert(page).values(Object.keys(siteAt(host)?.pages ?? { "/": 1 }).slice(0, 2).map((address) => ({ siteId, address, kind: address === "/" ? ("home" as const) : ("offer" as const), studied: true })));
  if (rivals.length) await db.insert(firm).values(rivals.map((one) => ({ siteId, name: one.split(".")[0], host: one, reason: "seen" })));
  await db.insert(fact).values([{ siteId, type: "phone", value: "+48 123 456 789", source: "owner", reference: "rozmowa", sourceDate: "2026-12-01" }, { siteId, type: "address", value: "Długa 5, Kraków", source: "owner", reference: "rozmowa", sourceDate: "2026-12-01" }]);
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values(await asked(siteId, set.id, 1, "Kto naprawia ekspresy?")).returning();
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial" }).returning();
  if (cited.length) {
    const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "Tekst", language: "pl", answeredAt: answeredAt ?? new Date() }).returning();
    await db.insert(answerSource).values(cited.map(({ url, title = null }, position) => ({ answerId, position, url, host: new URL(url).host, title, cited: true })));
  }
  return { siteId, runId };
}
const typed: string[] = [];
let chosen = PHRASES;
const joined = { buyingPhrases: async () => chosen, typeHosts: async (seen: { host: string }[]) => async () => void typed.push(...seen.map(({ host }) => host)) };
const nothing: StepDefinition = { key: "type_sources", units: () => [], run: async () => {} };
const go = (runId: string) => executeRun(runId, { trial: [nothing, ...auditSteps([]), ...outsideSteps(joined, []), judgeOutside] }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position))).map(({ key, status, errorCode }) => [key, errorCode ? `${status} ${errorCode}` : status]));
const rowsOf = async (runId: string) => new Map((await db.select().from(siteProbe).where(eq(siteProbe.runId, runId))).map((row) => [`${row.kind} ${row.address}${row.agent === "browser" ? "" : ` ${row.agent}`}`, row]));

it("[G.3] a repeat searches the phrases of point zero, whatever was learned about phrases since", async () => {
  const { siteId, runId } = await started("kowalski.example", { rivals: [] });
  const steps = outsideSteps(joined, []).slice(0, 1);
  const goes = async (kind: "point_zero" | "cycle", id: string) => {
    await db.update(run).set({ kind }).where(eq(run.id, id));
    await executeRun(id, { [kind]: steps }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    await db.update(run).set({ status: "done" }).where(eq(run.id, id));
    return (await rowsOf(id)).get("google chosen")!.facts;
  };
  expect(await goes("point_zero", runId)).toMatchObject({ phrases: PHRASES });
  chosen = ["zupełnie nowa fraza"];
  const [{ id }] = await db.insert(run).values({ siteId, kind: "trial" }).returning();
  expect(await goes("cycle", id)).toMatchObject({ phrases: PHRASES });
}, 60_000);

describe("[W4a] [W4b] [W4d] [W4e] everything around the website is read and kept with its answer", () => {
  it("ends done, with the evidence of every paid answer and nothing asked twice", async () => {
    const { siteId, runId } = await started("kowalski.example");
    await go(runId);
    expect(await stepsOf(runId)).toMatchObject({ read_google: "done", read_position: "done", snapshot_firms: "done", read_firms: "done", read_listing: "done", type_hosts: "done", visit_cited: "done", judge_outside: "done" });
    const rows = await rowsOf(runId);
    const paid = [...rows.values()].filter(({ callId }) => callId);
    expect(paid.every(({ rawResponseId }) => rawResponseId)).toBe(true);
    expect(rows.get("google chosen")!.facts).toMatchObject({ phrases: PHRASES });
    expect(rows.get("phrase naprawa ekspresu")!.facts).toMatchObject({ state: "found", overview: true, sources: [{ host: "poradnik.example" }], maps: [{ host: "kowalski.example" }] });
    expect(rows.get("google site")!.facts).toMatchObject({ total: 6 });
    expect(rows.get("labs rank")!.facts).toMatchObject({ rank: { first10: 3 } });
    expect(rows.get("links clean")!.facts).toMatchObject({ domains: 3, isWhole: true });
    expect(rows.get("links places")!.facts).toMatchObject({ places: [{ host: "katalog-uslug.example" }] });
    expect(rows.get("listing category")!.facts).toMatchObject({ others: 8, reviews: [10, 20, 30, 40, 50, 60, 70, 80], isWhole: true });
    expect(rows.get("web mentions")!.facts).toMatchObject({ count: 14 });
    // Without films among the sources of the assistants none are bought.
    expect([...rows.keys()].filter((key) => key.startsWith("web video"))).toEqual([]);
    const tags = (await db.select({ askKey: providerCall.askKey }).from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.state, "done")))).map(({ askKey }) => askKey);
    const visits = (await db.select().from(providerCall).where(and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "page_visit")))).length;
    expect(tags.length - new Set(tags).size).toBeLessThanOrEqual(visits);
    expect(typed).toContain("inny.example");
    expect(typed).not.toContain("rywal.example");
  }, 60_000);

  it("a second run within the week buys no answer about positions again", async () => {
    const { siteId, runId } = await started("kowalski.example", { rivals: ["rywal.example"] });
    await go(runId);
    const bought = () => db.$count(providerCall, and(eq(providerCall.siteId, siteId), eq(providerCall.endpoint, "site_rank")));
    expect(await bought()).toBe(1);
    const [{ id: next }] = await db.insert(run).values({ siteId, kind: "trial" }).returning();
    await go(next);
    expect(await bought()).toBe(1);
    expect((await rowsOf(next)).get("labs rank")!.facts).toMatchObject({ rank: { first10: 3 } });
  }, 60_000);
});

it("[N.1] the state of links comes from the answers of one measurement, without the words around a link", async () => {
  const { siteId, runId } = await started("kowalski.example", { rivals: ["rywal.example"] });
  expect(await linksNow(siteId)).toBeNull();
  await go(runId);
  await db.update(run).set({ kind: "point_zero", status: "done" }).where(eq(run.id, runId));
  const found = (await linksNow(siteId))!;
  expect(found).toMatchObject({ isClosed: false, isPartial: false, linking: { count: 3, isWhole: true, since: null }, gained: { since: expect.any(String) }, lost: { since: expect.any(String) }, history: [{ count: 3 }] });
  expect(found.linking!.hosts).toHaveLength(3);
  expect((await linkRows(siteId, runId)).broken!.rows).toEqual([{ url: "https://poradnik.example/najlepsze-serwisy", to: "https://kowalski.example/stary-cennik" }]);
  const [{ body }] = await db.select({ body: rawResponse.body }).from(siteProbe).innerJoin(rawResponse, eq(rawResponse.id, siteProbe.rawResponseId)).where(and(eq(siteProbe.runId, runId), eq(siteProbe.address, "broken")));
  const kept = gunzipSync(body).toString();
  expect(kept).toContain("poradnik.example");
  expect(kept).not.toContain("Jan");
}, 60_000);

describe("[W4d] an account without the part about links", () => {
  it("ends the run done and says so in every row of it", async () => {
    const { siteId, runId } = await started("kowalski.example", { rivals: ["rywal.example"] });
    data.control({ code: { status: 40204, at: "task", cost: 0 }, of: "backlinks" });
    await go(runId);
    expect(await stepsOf(runId)).toMatchObject({ read_position: "done", read_firms: "done" });
    const links = [...(await rowsOf(runId)).entries()].filter(([key]) => key.startsWith("links ") || key.startsWith("firm links"));
    expect(links.length).toBe(9);
    expect(links.every(([, { problem, rawResponseId }]) => problem === "module_inactive" && !rawResponseId)).toBe(true);
    await db.update(run).set({ kind: "point_zero", status: "done" }).where(eq(run.id, runId));
    expect(await linksNow(siteId)).toMatchObject({ isClosed: true, isPartial: true, linking: null, history: [] });
  }, 60_000);
  it("a refused address of the caller is an error and not a missing part", async () => {
    const { runId } = await started("kowalski.example", { rivals: [] });
    data.control({ code: { status: 40207, at: "task", cost: 0 }, of: "backlinks" });
    await go(runId);
    expect([...(await rowsOf(runId)).keys()].filter((key) => key.startsWith("links "))).toEqual([]);
    expect((await stepsOf(runId)).read_position).not.toBe("done");
  }, 60_000);
});

it("[W4c] [F8.4] a connected Bing is not bought again, and an old copy there is a confirmed finding with Bing's own answer", async () => {
  const { siteId, runId } = await started("kowalski.example", { rivals: [] });
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
  const [offer] = await db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.kind, "offer")));
  const [{ id: rawResponseId }] = await db.insert(rawResponse).values({ siteId, body: Buffer.from(""), bytes: 0, about: { source: "bing", property: "https://kowalski.example/", report: "GetUrlInfo" } }).returning();
  const [{ id: before }] = await db.insert(run).values({ siteId, kind: "drift", status: "done" }).returning();
  await db.insert(bingSource).values({ siteId, siteUrl: "https://kowalski.example/", sealedKey: "sealed", confirmedAt: ago(20) });
  await db.insert(bingPage).values({ siteId, pageId: offer.id, day: ago(1).toISOString().slice(0, 10), readAt: ago(1), discovered: ago(90), lastCrawl: ago(10), status: 200, rawResponseId });
  await db.insert(siteProbe).values({ siteId, runId: before, pageId: offer.id, kind: "page", address: offer.address, statusCode: 200, facts: { page: { title: "Cennik 2019", amounts: [] } }, at: ago(8) });
  // The run itself sees that the title is another one now.
  await go(runId);
  expect([...(await rowsOf(runId)).keys()]).not.toContain("google bing");
  const found = await db.select().from(finding).where(and(eq(finding.runId, runId), eq(finding.code, "bing_current")));
  expect(found).toMatchObject([{ stage: 1, evidence: "confirmed", receiver: "task", rawResponseId }]);
}, 60_000);

describe("[W4c] [O.8] the pages assistants and Google lead to", () => {
  it("visits each once, keeps its answer, and names those the sitemap lacks and the titles that are old", async () => {
    const { runId } = await started("kowalski.example", { rivals: [], cited: [{ url: "https://kowalski.example/cennik", title: "Cennik 2019" }, { url: "https://kowalski.example/cennik?utm_source=chatgpt.com", title: "Cennik" }, { url: "https://www.kowalski.example/stara-oferta", title: "Stara oferta" }, { url: "https://kowalski.example/oferta/przeglad", title: "kowalski.example" }, { url: "https://obcy.example/x" }] });
    await go(runId);
    const rows = await rowsOf(runId);
    expect(rows.get("cited https://www.kowalski.example/stara-oferta")).toMatchObject({ statusCode: 404, rawResponseId: expect.any(String) });
    expect([...rows.keys()].filter((key) => key.includes("/cennik") && key.startsWith("cited"))).toHaveLength(1);
    expect([...rows.keys()].some((key) => key.includes("obcy.example"))).toBe(false);
    // The home page and the first offer were visited as studied pages already.
    expect(rows.has("cited https://kowalski.example/")).toBe(false);
    expect(rows.get("cited sitemap")!.facts).toMatchObject({ partly: false, cited: 3, unlisted: ["https://kowalski.example/oferta/przeglad", "https://www.kowalski.example/stara-oferta"] });
    const { said } = rows.get("cited titles")!.facts as { said: { by: string; said: string; state: string; gone: string[] }[] };
    const of = (title: string) => said.find((one) => one.by === "chatgpt" && one.said === title);
    expect(of("Cennik 2019")).toMatchObject({ state: "old", gone: ["2019"] });
    expect(of("Cennik")).toMatchObject({ state: "current" });
    expect(of("kowalski.example")).toMatchObject({ state: "unknown" });
    expect(of("Stara oferta")).toMatchObject({ state: "unknown" });
    expect(said.filter(({ by }) => by === "google").every(({ state }) => state === "current")).toBe(true);
  }, 60_000);
});

describe("[W4c] a title is held only against a page that is known", () => {
  it.each([["first read after the title was", false, "unknown"], ["read before the title and unchanged since", true, "old"]])("a page %s", async (_, isSeenBefore, state) => {
    const days = (count: number) => new Date(Date.now() - count * 86_400_000);
    const { siteId, runId } = await started("kowalski.example", { rivals: [], cited: [{ url: "https://kowalski.example/", title: "Serwis pralek 2019" }], answeredAt: days(2) });
    if (isSeenBefore) {
      const [{ id: home }] = await db.select({ id: page.id }).from(page).where(and(eq(page.siteId, siteId), eq(page.address, "/")));
      const [{ id: earlier }] = await db.insert(run).values({ siteId, kind: "drift", status: "done", createdAt: days(3) }).returning();
      const { title } = siteAt("kowalski.example")!.pages["/"];
      await db.insert(siteProbe).values({ siteId, runId: earlier, kind: "page", address: "/", pageId: home, statusCode: 200, facts: { page: { title, description: null, canonical: null, amounts: [] } }, at: days(3) });
    }
    await go(runId);
    const { said } = (await rowsOf(runId)).get("cited titles")!.facts as { said: { by: string; state: string }[] };
    expect(said.find(({ by }) => by === "chatgpt")).toMatchObject({ state });
  }, 60_000);
  it("a page that is not studied, on a website that scripts fill in", async () => {
    // Its HTML has a menu and a footer of more than twenty words, and the studied pages were seen to change with scripts.
    const { runId } = await started("skrypt.example", { rivals: [], cited: [{ url: "https://skrypt.example/regulamin", title: "Serwis pralek" }] });
    await go(runId);
    const rows = await rowsOf(runId);
    expect(rows.get("cited https://skrypt.example/regulamin")).toMatchObject({ statusCode: 200 });
    const { said } = rows.get("cited titles")!.facts as { said: { by: string; state: string }[] };
    expect(said.find(({ by }) => by === "chatgpt")).toMatchObject({ state: "unknown" });
  }, 60_000);
  it("a page whose text comes with a script", async () => {
    const { runId } = await started("skrypt.example", { rivals: [], cited: [{ url: "https://skrypt.example/oferta/logo", title: "Identyfikacja wizualna" }] });
    await go(runId);
    const { said } = (await rowsOf(runId)).get("cited titles")!.facts as { said: { by: string; state: string }[] };
    expect(said.find(({ by }) => by === "chatgpt")).toMatchObject({ state: "unknown" });
  }, 60_000);
});

describe("[J.3] the first picture of the competitors", () => {
  it("[C7] a redirect to a closed page is not followed, and every file of a sitemap is kept", async () => {
    const { runId } = await started("kowalski.example", { rivals: ["okrezny.example"] });
    await go(runId);
    const rows = await rowsOf(runId);
    expect(rows.get("firm_page https://okrezny.example/oferta")).toMatchObject({ problem: "robots_refused", rawResponseId: null });
    expect([...rows.keys()].filter((key) => key.includes("zamkniete"))).toEqual([]);
    expect(rows.get("firm_file sitemap okrezny.example")!.facts).toMatchObject({ total: 2 });
    expect(rows.get("firm_file file 1 okrezny.example")).toMatchObject({ statusCode: 200, rawResponseId: expect.any(String) });
  }, 60_000);
  it("is taken under the app's own name, stays out of closed pages and never reaches the register or the model", async () => {
    const { siteId, runId } = await started("kowalski.example");
    const facts = await db.$count(fact);
    await go(runId);
    const rows = await rowsOf(runId);
    expect(rows.get("firm_file robots rywal.example")!.facts).toEqual({ state: "read" });
    expect(rows.get("firm_file sitemap rywal.example")!.facts).toMatchObject({ total: 3, partly: false });
    expect(rows.get("firm_page https://rywal.example/oferta")).toMatchObject({ statusCode: 200, facts: { page: { title: "Oferta Rywala" } } });
    expect(rows.get("firm_page https://rywal.example/cennik")).toMatchObject({ problem: "robots_refused", rawResponseId: null });
    expect(rows.get("firm_page https://trzeci.example/")).toMatchObject({ problem: "robots_refused", rawResponseId: null });
    expect(rows.get("firm_file robots cisza.example")).toMatchObject({ statusCode: null, problem: expect.any(String) });
    expect([...rows.keys()].filter((key) => key.startsWith("firm_page https://cisza"))).toEqual([]);
    // Without a sitemap the pages known from Google stand in, and are said not to be all.
    expect(rows.get("firm pages trzeci.example")!.facts).toMatchObject({ partly: true });
    expect(rows.has("firm pages rywal.example")).toBe(false);
    expect(rows.get("firm ads rywal.example")!.facts).toMatchObject({ count: 2, last: "2026-12-22" });
    expect(await db.$count(fact)).toBe(facts);
    expect(await db.$count(modelCall, eq(modelCall.siteId, siteId))).toBe(0);
    expect(await db.$count(rawResponse, eq(rawResponse.siteId, siteId))).toBeGreaterThan(0);
  }, 60_000);
  it("without competitors there is nothing to do, and the run is done", async () => {
    const { runId } = await started("kowalski.example", { rivals: [] });
    await go(runId);
    expect(await stepsOf(runId)).toMatchObject({ snapshot_firms: "done no_competitors", read_firms: "done no_competitors" });
  }, 60_000);
});

it("the month before starts on a Monday, so two runs of a week ask the same", () => {
  expect(monthBefore(new Date("2026-12-24T10:00:00Z"))).toBe("2026-11-23");
  expect(monthBefore(new Date("2026-12-21T00:00:00Z"))).toBe(monthBefore(new Date("2026-12-27T23:59:00Z")));
});

describe("[W4.G] the verdicts of a whole run", () => {
  const findingsOf = async (runId: string) => (await db.select().from(finding).where(eq(finding.runId, runId)).orderBy(asc(finding.stage), asc(finding.code))).filter(({ stage }) => stage < 3);
  it("each finding has its evidence, its strength and somebody who takes it", async () => {
    const { siteId, runId } = await started("kowalski.example", { rivals: ["rywal.example", "trzeci.example"], cited: [{ url: "https://kowalski.example/nie-ma", title: "Dawna oferta" }] });
    await go(runId);
    const found = await findingsOf(runId);
    const { index, candidate } = (await outsideNow(siteId))!;
    expect(index).toMatchObject({ verdict: "partial", first: "cited_gone" });
    expect(found.find(({ code }) => code === "bing_current")).toMatchObject({ stage: 1, evidence: "needs_access", missingAccess: "bing", receiver: "report" });
    expect(found.find(({ code }) => code === "cited_gone")).toMatchObject({ evidence: "confirmed", tool: "read_website", receiver: "task", strength: "strong", details: { platforms: ["chatgpt"], answers: 1 } });
    // What competitors have and we do not is input for later work, and no task.
    expect(found.filter(({ receiver }) => receiver === "input").map(({ code }) => code)).toEqual(["link_places", "phrase_gap"]);
    for (const one of found.filter(({ evidence }) => evidence === "confirmed")) expect(await db.$count(rawResponse, eq(rawResponse.id, one.rawResponseId!))).toBe(1);
    // Only four phrases were chosen here, and four say nothing about a firm.
    expect(candidate.verdict).toBeNull();
    const before = found.map(({ code }) => code);
    // Two people correct at once: neither leaves a second copy.
    await Promise.all([judgeAgain(siteId), judgeAgain(siteId), judgeAgain(siteId)]);
    expect((await findingsOf(runId)).map(({ code }) => code)).toEqual(before);
  }, 60_000);
  it.each([
    ["kowalski.example", { verdict: "works", first: null }, []],
    ["bezwizytowki.example", { verdict: "partial", first: "listing_missing" }, ["listing_missing"]],
    ["dwie.example", { verdict: "partial", first: "listing_twice" }, ["listing_twice"]],
    ["studio.example", { verdict: "partial" }, ["name_collision"]],
    ["mloda.example", { verdict: "works", first: null }, []],
  ])("[W4e] [W4a] %s", async (host, verdict, expected) => {
    const { siteId, runId } = await started(host, { rivals: [] });
    const [service] = siteAt(host)!.profile!.services as string[];
    chosen = ["", " kraków", " cena", " pilnie", " dziś", " w domu", " blisko", " tanio"].map((more) => `${service.toLowerCase()}${more}`);
    await go(runId);
    const { candidate, outside } = (await outsideNow(siteId))!;
    expect(candidate).toMatchObject(verdict);
    expect((await findingsOf(runId)).map(({ code }) => code)).toEqual(expect.arrayContaining(expected));
    // A young website is unknown to the database, and that is said instead of a zero.
    if (host === "mloda.example") expect([outside.rank?.isEmpty, candidate.checks.find(({ code }) => code === "labs_visibility")!.details.known]).toEqual([true, 0]);
  }, 60_000);
});
