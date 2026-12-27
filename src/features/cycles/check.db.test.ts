import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auditSteps, LOOK } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { fact, page, providerError, run, site, siteChange, siteProbe, websiteTurn } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { newSite } from "@/test/sites";
import { editPage, siteAt } from "@/test/websites/websites";
import { checkChanges } from "./check";

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
const HOST = "wzor.example";
const OFFER = "/oferta/stoly";
const website = siteAt(HOST)!;
beforeEach(async () => {
  data.control({ reset: true });
  for (const table of [providerError, site, websiteTurn]) await db.delete(table);
});
afterEach(() => {
  editPage();
  delete website.dead;
  website.sitemap = ["/", OFFER];
  delete website.pages[OFFER].status;
});
afterAll(async () => {
  await data.close();
  await db.delete(site);
  await db.$client.end();
});

async function go(siteId: string, kind: "trial" | "drift") {
  const [{ id }] = await db.insert(run).values({ siteId, kind }).returning();
  await executeRun(id, { trial: auditSteps([]), drift: [LOOK] }, new AbortController().signal, { tries: 1, firstPauseMs: 1 });
}
async function measured() {
  const { id: siteId } = await newSite(HOST, { country: "PL", language: "pl", locationCode: 2616 });
  await db.insert(page).values([{ siteId, address: "/", kind: "home", studied: true }, { siteId, address: OFFER, kind: "offer", studied: true }]);
  await go(siteId, "trial");
  return siteId;
}
const checks = async (siteId: string) => Object.fromEntries((await db.select().from(siteChange).where(eq(siteChange.siteId, siteId)).orderBy(asc(siteChange.at))).map(({ field, checked }) => [field, checked && { ok: checked.ok, codes: checked.codes, stale: checked.stale, ...(checked.once && { once: true }) }]));
/** What was wrong once is read again some minutes later. */
const minutesLater = () => db.update(siteChange).set({ checked: sql`jsonb_set(checked, '{at}', to_jsonb((now() - interval '5 minutes')::text))` }).where(sql`checked is not null`);
const GOOD = { ok: true, codes: [], stale: [] };

describe("[P.5] a changed page is read again", () => {
  it("once, and is well when nothing is wrong with it", async () => {
    const siteId = await measured();
    editPage({ host: HOST, path: OFFER, from: '"title":"Stoły na wymiar"', to: '"title":"Stoły z dębu"' });
    await go(siteId, "drift");
    await db.insert(siteChange).values({ siteId, at: new Date(), field: "robots", before: "a", after: "b", planned: false });
    await checkChanges(siteId);
    expect(await checks(siteId)).toEqual({ title: GOOD, robots: null });
    const [first] = await db.select().from(siteChange).where(and(eq(siteChange.siteId, siteId), eq(siteChange.field, "title")));
    expect(new Date(first.checked!.at).getTime()).toBeGreaterThan(first.at.getTime() - 1000);
    await checkChanges(siteId);
    expect((await db.select().from(siteChange).where(eq(siteChange.id, first.id)))[0].checked).toEqual(first.checked);
  });

  it("and says what is wrong: closed to search, and not in the sitemap", async () => {
    const siteId = await measured();
    editPage({ host: HOST, path: OFFER, from: '"title":"Stoły na wymiar"', to: '"head":"<meta name=\\\\"robots\\\\" content=\\\\"noindex\\\\">","title":"Stoły z dębu"'.replaceAll("\\\\", "\\") });
    website.sitemap = ["/"];
    await go(siteId, "drift");
    expect(await checkChanges()).toEqual([siteId]);
    await minutesLater();
    expect(await checkChanges()).toEqual([]);
    expect(await checks(siteId)).toEqual({ title: { ok: false, codes: ["noindex", "sitemap_route_missing"], stale: [] } });
  });

  it("[U.1] and is wrong only when a second reading some minutes later says the same", async () => {
    const siteId = await measured();
    editPage({ host: HOST, path: OFFER, from: '"title":"Stoły na wymiar"', to: '"title":"Stoły z dębu"' });
    await go(siteId, "drift");
    const once = { ok: false, codes: ["page_status"], stale: [], once: true };
    website.pages[OFFER].status = 502;
    expect(await checkChanges(siteId)).toEqual([siteId]);
    // A second one within the same deployment counts for nothing.
    expect(await checkChanges(siteId)).toEqual([]);
    expect(await checks(siteId)).toMatchObject({ title: once });
    delete website.pages[OFFER].status;
    await minutesLater();
    await checkChanges(siteId);
    expect(await checks(siteId)).toEqual({ title: GOOD });

    await db.update(siteChange).set({ checked: null });
    website.pages[OFFER].status = 502;
    await checkChanges(siteId);
    await minutesLater();
    await checkChanges(siteId);
    expect(await checks(siteId)).toEqual({ title: { ok: false, codes: expect.arrayContaining(["page_status"]), stale: [] } });
  });

  it("and is read at most twice: a website that shows another fault each time keeps nothing going", async () => {
    const siteId = await measured();
    editPage({ host: HOST, path: OFFER, from: '"title":"Stoły na wymiar"', to: '"title":"Stoły z dębu"' });
    await go(siteId, "drift");
    website.pages[OFFER].status = 502;
    expect(await checkChanges(siteId)).toEqual([siteId]);
    delete website.pages[OFFER].status;
    website.sitemap = ["/"];
    await minutesLater();
    expect(await checkChanges(siteId)).toEqual([]);
    // No verdict: the two readings do not agree.
    expect(await checks(siteId)).toMatchObject({ title: { ok: false, codes: ["sitemap_route_missing"], once: true } });
    await minutesLater();
    const [before] = await db.select().from(siteChange).where(eq(siteChange.siteId, siteId));
    await checkChanges(siteId);
    expect((await db.select().from(siteChange).where(eq(siteChange.siteId, siteId)))[0].checked).toEqual(before.checked);
  });

  it("finds a new price that the facts do not know, however many other numbers they do not know", async () => {
    const { id: siteId } = await newSite("kowalski.example", { confirmedAt: new Date() });
    const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/", kind: "home", studied: true }).returning();
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", status: "done" }).returning();
    const about = { siteId, runId, at: new Date() };
    await db.insert(siteProbe).values([
      { ...about, kind: "page", address: "/", pageId, statusCode: 200, finalAddress: "https://kowalski.example/", facts: {} },
      { ...about, kind: "content", address: "files", facts: { files: [], documents: [] } },
    ]);
    const list = Array.from({ length: 30 }, (_, i) => `Usługa z cennika numer ${1000 + i} kosztuje ${2000 + i} zł brutto.`);
    editPage({ host: "kowalski.example", path: "/", from: "Naprawa ekspresu od 200 zł brutto.", to: `${list.join('","')}","Naprawa ekspresu od 210 zł brutto.` });
    await db.insert(siteChange).values({ siteId, pageId, at: new Date(), field: "price", before: "200 pln", after: "210 pln", planned: false });
    const codes = async () => {
      await db.update(siteChange).set({ checked: null });
      await checkChanges(siteId);
      return (await checks(siteId)).price!.codes;
    };
    expect(await codes()).toContain("numbers_unregistered");
    await db.insert(fact).values({ siteId, type: "price", value: "od 210 zł brutto", source: "owner", reference: "email", sourceDate: "2026-12-20" });
    expect(await codes()).not.toContain("numbers_unregistered");
  });

  it("names the other pages on which the old price still stands, and none once they changed too", async () => {
    // Both pages give one price.
    editPage({ host: HOST, path: "/", from: "i datę.", to: "i datę. Stół z dębu od 3 200 zł brutto." });
    const siteId = await measured();
    editPage({ host: HOST, path: OFFER, from: "3 200 zł", to: "3 900 zł" });
    await go(siteId, "drift");
    await checkChanges(siteId);
    await minutesLater();
    await checkChanges(siteId);
    expect(await checks(siteId)).toEqual({ description: GOOD, price: { ok: false, codes: [], stale: ["/"] } });
    await db.update(siteChange).set({ checked: null });
    // The home page follows before the app has read it again.
    editPage({ host: HOST, path: "/", from: "3 200 zł", to: "3 900 zł" });
    await checkChanges(siteId);
    expect(await checks(siteId)).toMatchObject({ price: GOOD });
  });

  it("later when nothing answers now, and never for a date or an old change", async () => {
    const siteId = await measured();
    const [{ id: pageId }] = await db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.address, OFFER)));
    const change = { siteId, pageId, planned: false, before: "a", after: "b" };
    await db.insert(siteChange).values([{ ...change, at: new Date(), field: "title" }, { ...change, at: new Date(), field: "date" }, { ...change, at: new Date(Date.now() - 8 * 86_400_000), field: "canonical" }]);
    website.dead = true;
    await checkChanges(siteId);
    expect(await checks(siteId)).toEqual({ title: null, date: null, canonical: null });
    delete website.dead;
    await checkChanges(siteId);
    expect(await checks(siteId)).toEqual({ title: GOOD, date: null, canonical: null });
  });
});
