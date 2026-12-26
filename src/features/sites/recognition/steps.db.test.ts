import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { appSetting, fact, finding, modelCall, page, pageReading, providerCall, providerError, rawResponse, run, runStep, site } from "@/platform/db/schema";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, startFakeModels } from "@/test/openrouter/server";
import { executeRun } from "@/platform/runs/execute-run";
import { storedAnswer } from "@/platform/providers/dataforseo";
import { pauseProvider } from "@/platform/providers/errors";
import { siteAt } from "@/test/websites/websites";
import { competitorsOf } from "./competitors";
import { closeFact, confirmFact, registerOf } from "./facts";
import { pageText } from "@/platform/providers/dataforseo";
import { proposalsOf } from "./proposal";
import { profileOf } from "./profile";
import { needsJavaScript, readingsOf, usable } from "./readings";
import { RECOGNITION_STEPS } from "./steps";
import { numbersIn } from "@/lib/text";

const data = await startFake();
const model = await startFakeModels();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("OPENROUTER_TEST_URL", model.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
vi.stubEnv("OPENROUTER_API_KEY", FAKE_KEY);
beforeEach(async () => {
  data.control({ reset: true });
  model.control({ reset: true });
  await db.delete(providerError);
  await db.delete(site);
  const value = JSON.stringify({ sealed: null, reading: MODEL, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
});
afterAll(async () => {
  await Promise.all([data.close(), model.close()]);
  await db.$client.end();
});

/** A site just added: only its address is known. */
async function newSite(host: string) {
  const [one] = await db.insert(site).values({ typedAddress: host, displayUrl: `https://${host}/`, host }).returning();
  return one;
}
const execute = (runId: string) => executeRun(runId, { recognition: RECOGNITION_STEPS }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
async function start(siteId: string) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "recognition" }).returning();
  return runId;
}
async function recognised(host: string) {
  const { id: siteId } = await newSite(host);
  const runId = await start(siteId);
  await execute(runId);
  return { siteId, runId };
}
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId))).map(({ key, status, errorCode }) => [key, errorCode ? `${status} ${errorCode}` : status]));
const factsOf = (siteId: string) => db.select().from(fact).where(and(eq(fact.siteId, siteId), isNull(fact.until)));
const marketAsked = () => data.log.filter(({ path }) => /serp\/|dataforseo_labs|domain_analytics|business_data/.test(path) && !path.includes("locations"));

describe("a website that can be read", () => {
  it("[W0.2] [W1.1] is read page by page, with its raw answers kept", async () => {
    const { siteId, runId } = await recognised("kowalski.example");
    expect(await stepsOf(runId)).toEqual({ read_home: "done", read_pages: "done", read_facts: "done", build_register: "done", read_market: "done" });
    const pages = await db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true)));
    expect(pages.map(({ address }) => address).sort()).toEqual(["/", "/blog/odkamienianie", "/cennik", "/o-nas", "/oferta/naprawa", "/oferta/przeglad"]);
    const readings = await readingsOf(runId);
    expect(readings.every(({ html, plain }) => html?.rawResponseId && plain?.callId && plain.words! >= 30)).toBe(true);
    expect(await db.$count(rawResponse, eq(rawResponse.siteId, siteId))).toBeGreaterThanOrEqual(12);
  });

  it("[U.5] is read by the model only within the limit of the run, and waits there", async () => {
    const { id: siteId } = await newSite("kowalski.example");
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "recognition", readingLimit: "0.01" }).returning();
    await execute(runId);
    expect(await stepsOf(runId)).toEqual({ read_home: "done", read_pages: "done", read_facts: "waiting reading_limit", build_register: "queued", read_market: "queued" });
    expect(model.asked).toEqual([]);
  });

  it("[W1.2] [W1.6] [C1] [F0.1] has a register of facts with their sentence and page, all of its numbers in it, and nothing made up", async () => {
    const { siteId, runId } = await recognised("kowalski.example");
    const facts = await factsOf(siteId);
    expect(facts.every(({ quote, pageId, pageReadingId, source }) => quote && pageId && pageReadingId && source === "site")).toBe(true);
    expect(facts.map(({ value }) => value).join("\n")).not.toMatch(/Wielka Firma|777/);
    const all = facts.map(({ quote }) => quote).join("\n");
    for (const words of ["Na rynku od 2011 roku", "NIP 1234567890", "Dojazd 40 zł", "Diagnoza 0 zł", "4,8 na 5 ze 120", "co 3 miesiące"]) expect(all).toContain(words);
    // Every page keeps the footer it has; the register shows it once with six addresses.
    expect(facts.filter(({ quote }) => quote!.includes("Na rynku od 2011"))).toHaveLength(6);
    expect((await registerOf(siteId)).facts.filter(({ quote }) => quote!.includes("Na rynku od 2011")).map(({ addresses }) => addresses.length)).toEqual([6]);
    // Whatever number a person reads on a page is in a fact of that page.
    for (const { page: one, plain } of await readingsOf(runId)) {
      const { text } = pageText((await storedAnswer(plain!.callId!)) as Parameters<typeof pageText>[0]);
      const held = facts.filter(({ pageId }) => pageId === one.id).flatMap(({ quote }) => numbersIn(quote!));
      expect(numbersIn(text).filter((number) => !held.includes(number)), one.address).toEqual([]);
    }
    expect(facts.find(({ type }) => type === "phone")).toMatchObject({ inStructuredData: true });
    expect(facts.find(({ type }) => type === "person")).toMatchObject({ value: "Jan Kowalski", inStructuredData: false });
    const dropped = await db.select().from(pageReading).where(and(eq(pageReading.runId, runId), eq(pageReading.how, "plain")));
    expect(dropped.every(({ droppedClaims }) => droppedClaims! >= 1)).toBe(true);
  });

  it("[W1.3] has its two prices of one service shown side by side, measured", async () => {
    const { siteId } = await recognised("kowalski.example");
    const found = await db.select().from(finding).where(eq(finding.siteId, siteId));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ code: "price_differs", stage: 4, receiver: "task", evidence: "confirmed", tool: "page_text", details: { subject: "Naprawa ekspresu", sides: [{ value: "od 200 zł brutto", address: "/", read: true }, { value: "od 250 zł brutto", address: "/cennik", read: true }] } });
  });

  it("[W0.1] [W0.3] [W1.5] [E.1] has a proposal of its profile and competitors from the results only", async () => {
    const { siteId } = await recognised("kowalski.example");
    const { profile, competitors, listing, domain_age: age, brand_search: brand } = await proposalsOf(siteId);
    expect(profile).toMatchObject({ brand: "Serwis Kowalski", variants: ["Kowalski"], businessType: "local_service", country: "PL", city: "Kraków", services: ["Naprawa ekspresu", "Przegląd ekspresu"] });
    expect(listing!.found.length).toBeGreaterThan(0);
    expect(age!.created).toMatch(/^\d{4}-/);
    expect(brand!.ownRank).not.toBeNull();
    expect(competitors!.searches.map(({ query }) => query).sort()).toEqual(["Naprawa ekspresu Kraków", "Przegląd ekspresu Kraków"]);
    expect(competitors!.market).toMatchObject({ country: "PL", language: "pl", city: "Kraków", locationCode: 9000002 });
    const seen = new Set([...competitors!.searches.flatMap(({ organic, maps }) => [...organic, ...(maps ?? [])].map(({ host }) => host)), ...competitors!.shared!.map(({ host }) => host)].map((host) => host?.replace(/^www\./, "")));
    const firms = competitorsOf(competitors!, { host: "kowalski.example", names: ["Serwis Kowalski"], cids: [] });
    expect(firms.length).toBeGreaterThan(0);
    expect(firms.every(({ host, cid }) => (host ? seen.has(host) : cid))).toBe(true);
  });
});

it("[W1.1] a page empty without JavaScript is read with it, and that is noted", async () => {
  const { siteId, runId } = await recognised("skrypt.example");
  const readings = await readingsOf(runId);
  expect(readings.map((one) => [one.page.address, needsJavaScript(one)])).toEqual([["/", true], ["/oferta/logo", true]]);
  expect((await factsOf(siteId)).map(({ value }) => value)).toContain("od 1 200 zł netto");
  expect((await proposalsOf(siteId)).listing).toEqual({ found: [] });
});

it("[W1.6] [W0.5] a website that refuses the reader gives no facts, no numbers and no questions about the market", async () => {
  const { siteId, runId } = await recognised("brama.example");
  expect(await stepsOf(runId)).toMatchObject({ read_facts: "failed site_not_read", read_market: "failed market_unknown" });
  expect(await factsOf(siteId)).toEqual([]);
  expect((await readingsOf(runId))[0].plain).toMatchObject({ problem: "reader_refused", words: null });
  expect(marketAsked()).toEqual([]);
  expect(await db.$count(modelCall, eq(modelCall.siteId, siteId))).toBe(0);
});

it("[W0.5] nothing is asked about the market while the model is paused, and each question once after it", async () => {
  const { id: siteId } = await newSite("kowalski.example");
  const runId = await start(siteId);
  await pauseProvider("openrouter", "no_credit");
  await execute(runId);
  expect((await db.select().from(run).where(eq(run.id, runId)))[0].status).toBe("waiting");
  expect(marketAsked()).toEqual([]);
  const texts = await db.$count(providerCall, eq(providerCall.siteId, siteId));
  await db.delete(providerError);
  await db.update(run).set({ status: "queued" }).where(eq(run.id, runId));
  await execute(runId);
  expect(await stepsOf(runId)).toMatchObject({ read_market: "done" });
  const calls = await db.select().from(providerCall).where(eq(providerCall.siteId, siteId));
  expect(calls.filter(({ endpoint }) => endpoint === "page_text")).toHaveLength(texts);
  expect(marketAsked()).toHaveLength(7);
});

it("two cities of one name leave the choice to a person, and the market is the country", async () => {
  const { siteId } = await recognised("studio.example");
  const { competitors, profile } = await proposalsOf(siteId);
  expect(profile!.city).toBe("Dąbrówce");
  expect(competitors!.market).toMatchObject({ country: "PL", locationCode: 2616 });
});

describe("[F0.1] a second recognition", () => {
  const again = async (siteId: string) => {
    const runId = await start(siteId);
    await execute(runId);
    return runId;
  };
  it("adds nothing twice, and loses nothing of a page that could not be read this time", async () => {
    const { siteId } = await recognised("kowalski.example");
    const before = (await factsOf(siteId)).map(({ id }) => id).sort();
    await again(siteId);
    expect((await factsOf(siteId)).map(({ id }) => id).sort()).toEqual(before);
    data.control({ code: { at: "task", status: 50000 } } as never);
    await again(siteId);
    expect((await factsOf(siteId)).map(({ id }) => id).sort()).toEqual(before);
  });
  /** Rewrites a page of an invented website, runs, and puts it back. */
  const withPage = async (host: string, path: string, lines: (now: string[]) => string[], run: () => Promise<void>) => {
    const page = siteAt(host)!.pages[path];
    const before = page.lines;
    page.lines = lines(before);
    try {
      await run();
    } finally {
      page.lines = before;
    }
  };
  it("[W1.3] sees a new contradiction when only one of two equal pages changes, and keeps what another page still says", async () => {
    const same = "Naprawa ekspresu od 250 zł brutto.";
    await withPage("kowalski.example", "/", (now) => now.map((line) => (line.startsWith("Naprawa ekspresu od 200") ? same : line)), async () => {
      const { siteId } = await recognised("kowalski.example");
      expect((await registerOf(siteId)).findings).toEqual([]);
      const footer = (await registerOf(siteId)).facts.find(({ quote }) => quote?.includes("Na rynku od 2011"))!;
      await confirmFact(siteId, null as never, footer.id);
      await withPage("kowalski.example", "/", (now) => now.map((line) => (line === same ? "Naprawa ekspresu od 200 zł brutto." : line)).filter((line) => !line.includes("Na rynku")), async () => {
        await again(siteId);
        const { findings, facts } = await registerOf(siteId);
        expect(findings.map(({ code, evidence }) => [code, evidence])).toEqual([["price_differs", "confirmed"]]);
        // The footer left one page of six, so nothing confirmed is gone.
        expect(facts.find(({ quote }) => quote?.includes("Na rynku od 2011"))).toMatchObject({ addresses: expect.not.arrayContaining(["/"]), confirmedAt: expect.any(Date) });
        // Closing one side ends the contradiction at once.
        await closeFact(siteId, facts.find(({ value }) => value === "od 250 zł brutto")!.id);
        expect((await registerOf(siteId)).findings).toEqual([]);
      });
    });
  });
  it("a page whose scripts could not be read this time loses nothing", async () => {
    const { siteId } = await recognised("skrypt.example");
    const before = (await factsOf(siteId)).map(({ id }) => id).sort();
    await db.update(site).set({ confirmedAt: new Date(), brand: "S", country: "PL", language: "pl" }).where(eq(site.id, siteId));
    expect(before.length).toBeGreaterThan(0);
    await withPage("skrypt.example", "/", () => [], () => withPage("skrypt.example", "/oferta/logo", () => [], async () => {
      const runId = await again(siteId);
      expect((await factsOf(siteId)).map(({ id }) => id).sort()).toEqual(before);
      expect((await readingsOf(runId)).map(usable)).toEqual([null, null]);
    }));
  });
  it("a side that was not seen this time is not called measured", async () => {
    const { siteId } = await recognised("kowalski.example");
    await db.update(page).set({ studied: false }).where(and(eq(page.siteId, siteId), eq(page.address, "/cennik")));
    await db.update(site).set({ confirmedAt: new Date(), brand: "S", country: "PL", language: "pl" }).where(eq(site.id, siteId));
    await again(siteId);
    expect((await registerOf(siteId)).findings).toMatchObject([{ code: "price_differs", evidence: "hypothesis", details: { sides: [{ read: true }, { read: false }] } }]);
  });
  it("[C7] a market saved in the middle of a run does not mix two markets in one count", async () => {
    const { id: siteId } = await newSite("kowalski.example");
    const runId = await start(siteId);
    await pauseProvider("openrouter", "no_credit");
    await execute(runId);
    await db.delete(providerError);
    let changed = false;
    const steps = RECOGNITION_STEPS.map((step) => (step.key !== "read_market" ? step : { ...step, atOnce: 1, run: async (unit: string, context: Parameters<typeof step.run>[1]) => {
      if (unit === "service 1") changed = Boolean(await db.update(site).set({ city: "Warszawa", locationCode: 9000003, services: ["Coś innego"], businessType: "local_service", confirmedAt: new Date(), brand: "S", country: "PL", language: "pl" }).where(eq(site.id, siteId)));
      return step.run(unit, context);
    } }));
    await db.update(run).set({ status: "queued" }).where(eq(run.id, runId));
    await executeRun(runId, { recognition: steps }, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
    expect(changed).toBe(true);
    const { competitors } = await proposalsOf(siteId);
    expect(competitors).toMatchObject({ market: { city: "Kraków" }, searches: [{ query: "Naprawa ekspresu Kraków" }, { query: "Przegląd ekspresu Kraków" }] });
    expect((await profileOf(siteId))!).toMatchObject({ otherMarket: true, firms: [] });
  });
  it("closes a fact whose sentence left its page, but only reports one a person confirmed", async () => {
    const { siteId } = await recognised("kowalski.example");
    const [one] = await factsOf(siteId);
    const gone = { siteId, source: "site" as const, pageId: one.pageId, pageReadingId: one.pageReadingId, type: "number" as const };
    const [old] = await db.insert(fact).values({ ...gone, value: "12 lat", quote: "Mamy 12 lat doświadczenia." }).returning();
    // The page has another price for it now: one price, and one confirmed that is gone, are not two prices.
    const [kept] = await db.insert(fact).values({ ...gone, type: "price", subject: "Przegląd ekspresu", value: "70 zł brutto", quote: "Przegląd ekspresu kosztuje 70 zł brutto.", confirmedAt: new Date() }).returning();
    const runId = await again(siteId);
    const open = (await factsOf(siteId)).map(({ id }) => id);
    expect([open.includes(old.id), open.includes(kept.id)]).toEqual([false, true]);
    expect((await db.select().from(finding).where(eq(finding.runId, runId))).map(({ code, details }) => `${code} ${(details as { subject: string }).subject}`).sort()).toEqual(["confirmed_fact_gone Przegląd ekspresu", "price_differs Naprawa ekspresu"]);
  });
});
