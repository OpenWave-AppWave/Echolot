import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { firm, place, type PlaceReason, run, runPlan, site, siteLookalike, siteProbe, websiteTurn } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { startFake } from "@/test/dataforseo/server";
import { newMember, newSite } from "@/test/sites";
import { FILES } from "@/test/websites/websites";
import { planLinks } from "./plan";
import { checkPlaces, collectPlaces, type Joined } from "./steps";

const fake = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", fake.url);
vi.stubEnv("WEBSITES_TEST_URL", fake.url);
beforeEach(async () => {
  fake.control({ reset: true });
  FILES.clear();
  for (const table of [site, websiteTurn]) await db.delete(table);
});
afterAll(async () => {
  await fake.close();
  await db.$client.end();
});

const at = "2026-12-01T10:00:00.000Z";
const TEXT = "Wybraliśmy firmy, które w tym mieście naprawiają ekspresy, a przy każdej piszemy, ile czeka się na wizytę, co obejmuje przegląd i kto odbiera sprzęt z biura, bo o to najczęściej pytają nas czytelnicy tej strony. ";
const page = (address: string, body: string) => void FILES.set(address, `<!doctype html><html><title>Strona</title><body><p>${TEXT}</p>${body}</body></html>`);
const LINK = '<a href="https://www.kowalski.example/oferta/naprawa">Serwis</a>';

async function newFirm() {
  const by = await newMember();
  const { id: siteId } = await newSite("kowalski.example", { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: by });
  await db.insert(firm).values({ siteId, name: "Rywal", host: "rywal.example", alsoHosts: ["rywal-serwis.example"], reason: "seen" });
  await db.insert(siteLookalike).values({ siteId, kind: "host", value: "kowalski-ogrody.example", by });
  return siteId;
}
type Kind = "cycle" | "links";
async function go(siteId: string, kind: Kind, steps: Parameters<typeof executeRun>[1][Kind], parameters = {}) {
  const [{ id }] = await db.insert(run).values({ siteId, kind, parameters }).returning();
  await executeRun(id, { [kind]: steps }, new AbortController().signal, { tries: 1, firstPauseMs: 1 });
  return id;
}
const reason = (url: string): PlaceReason => ({ code: "cited", urls: [url], answers: 3, of: 9, type: "ranking", at });
const added = async (siteId: string, host: string, more: Partial<typeof place.$inferInsert> = {}) => (await db.insert(place).values({ siteId, host, reasons: [reason(`https://${host}/lista`)], ...more }).returning())[0];
const placeOf = async (siteId: string, host: string) => (await db.select().from(place).where(and(eq(place.siteId, siteId), eq(place.host, host))))[0];
const look = (siteId: string, parameters = {}) => go(siteId, "links", [checkPlaces], parameters);
/** A week goes by for what was looked at. */
const weekLater = async (siteId: string) => {
  for (const one of await db.select().from(place).where(eq(place.siteId, siteId)))
    if (one.checked) await db.update(place).set({ checked: { ...one.checked, at: new Date(Date.parse(one.checked.at) - 7 * 86_400_000).toISOString() }, missedAt: one.missedAt && new Date(one.missedAt.getTime() - 7 * 86_400_000) }).where(eq(place.id, one.id));
};

describe("[N.2] places are gathered from what a measurement stored", () => {
  const told = (more: Partial<Awaited<ReturnType<Joined["linksOf"]>>> = {}, cited = [{ host: "portal.example", type: "ranking" as const, answers: 3, urls: ["https://portal.example/lista"] }]): Joined => ({
    citedIn: async () => ({ cited, asked: 9, at }), linksOf: async () => ({ rivals: { rows: [], at }, mentions: { rows: [], at }, broken: { rows: [], at }, ...more }),
  });

  it("[D.1] each website is one record: cited, linking to competitors and writing about two of them", async () => {
    const siteId = await newFirm();
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "cycle", status: "done" }).returning();
    const [rival] = await db.select().from(firm).where(eq(firm.siteId, siteId));
    const [other] = await db.insert(firm).values({ siteId, name: "Drugi", host: "drugi.example", reason: "seen" }).returning();
    const article = { kind: "article", firmIds: [rival.id, other.id], at, url: "https://gazeta.example/dwie-firmy", before: null, after: "Dwie firmy", consequence: "inform" };
    await db.insert(siteProbe).values({ siteId, runId, kind: "web", address: "changes", at: new Date(), facts: { from: null, to: at, have: {}, reviews: "unknown", reviewsOf: 0, changes: [article, { ...article, firmIds: [rival.id], url: "https://jedna.example/a" }] } });
    await go(siteId, "cycle", [collectPlaces([], told({ rivals: { rows: [{ host: "portal.example", firms: 2 }, { host: "rywal-serwis.example", firms: 2 }, { host: "kowalski-ogrody.example", firms: 2 }], at } }))]);
    const rows = await db.select().from(place).where(eq(place.siteId, siteId));
    expect(Object.fromEntries(rows.map(({ host, reasons }) => [host, reasons.map(({ code }) => code)]))).toEqual({ "portal.example": ["cited", "rivals"], "gazeta.example": ["press"] });
    // The pages are looked at next, for free.
    expect(await db.select({ kind: runPlan.kind }).from(runPlan).where(eq(runPlan.siteId, siteId))).toEqual([{ kind: "links" }]);
  });

  it("a later measurement takes away what is over, and leaves what a person took up and what it could not read", async () => {
    const siteId = await newFirm();
    await added(siteId, "over.example");
    await added(siteId, "sent.example", { state: "sent" });
    await added(siteId, "gazeta.example", { reasons: [{ code: "mention", pages: [{ url: "https://gazeta.example/a", title: null }], at }] });
    await go(siteId, "cycle", [collectPlaces([], told({ mentions: null }))]);
    const rows = await db.select().from(place).where(eq(place.siteId, siteId));
    expect(Object.fromEntries(rows.map(({ host, state, reasons }) => [host, [state, reasons.length]]))).toEqual({ "portal.example": ["todo", 1], "sent.example": ["sent", 0], "gazeta.example": ["todo", 1] });
  });
});

describe("[N.3] the weekly look at the pages", () => {
  it("a place with the link turns to 'there is a link' by itself, with what kind of a link it is", async () => {
    const siteId = await newFirm();
    await added(siteId, "portal.example", { state: "sent" });
    page("portal.example/lista", LINK.replace("<a", '<a rel="nofollow"'));
    await look(siteId);
    expect(await placeOf(siteId, "portal.example")).toMatchObject({ state: "linked", changedById: null, checked: { pages: [{ outcome: "link", to: "https://www.kowalski.example/oferta/naprawa", kinds: ["nofollow"] }] } });
  });

  it("a link that is taken off is gone within two weekly looks", async () => {
    const siteId = await newFirm();
    await added(siteId, "portal.example", { state: "linked" });
    page("portal.example/lista", "Serwis Kowalski");
    await look(siteId);
    expect(await placeOf(siteId, "portal.example")).toMatchObject({ state: "linked", missedAt: expect.any(Date) });
    await weekLater(siteId);
    await look(siteId);
    expect((await placeOf(siteId, "portal.example")).state).toBe("gone");
  });

  it("the page that had the link stays watched when the measurement has other evidence, or none", async () => {
    const siteId = await newFirm();
    const { id } = await added(siteId, "portal.example");
    page("portal.example/lista", LINK);
    await look(siteId);
    await db.update(place).set({ reasons: [] }).where(eq(place.id, id));
    page("portal.example/lista", "Serwis Kowalski");
    for (const state of ["linked", "gone"]) {
      await weekLater(siteId);
      await look(siteId);
      expect((await placeOf(siteId, "portal.example")).state).toBe(state);
    }
    page("portal.example/lista", LINK);
    await weekLater(siteId);
    await look(siteId);
    expect((await placeOf(siteId, "portal.example")).state).toBe("linked");
  });

  it("a page with a working and a dead link gives both, and a refused place is watched until the dead one is mended", async () => {
    const siteId = await newFirm();
    await added(siteId, "poradnik.example", { reasons: [{ code: "dead", pages: [{ url: "https://poradnik.example/a", to: "https://kowalski.example/stara" }], at }] });
    page("poradnik.example/a", `${LINK}<a href="https://kowalski.example/stara">Dawna oferta</a>`);
    page("kowalski.example/oferta/naprawa", "Oferta");
    await look(siteId);
    expect(await placeOf(siteId, "poradnik.example")).toMatchObject({ state: "linked", checked: { pages: [{ outcome: "link" }, { outcome: "dead_link", to: "https://kowalski.example/stara" }] } });
    page("kowalski.example/stara", "Znów działa");
    await db.update(place).set({ state: "dropped", dropReason: "refused", reasons: [] });
    await weekLater(siteId);
    await look(siteId);
    expect((await placeOf(siteId, "poradnik.example")).checked!.pages.map(({ outcome }) => outcome)).toEqual(["link"]);
  });

  it("follows a redirect of the page, and says of a page it may not or cannot read that it was not read", async () => {
    const siteId = await newFirm();
    await added(siteId, "zamkniete.example", { state: "linked" });
    await added(siteId, "skrypt.example", { state: "linked" });
    page("zamkniete.example/lista", LINK);
    FILES.set("zamkniete.example/robots.txt", "User-agent: *\nDisallow: /lista\n");
    FILES.set("skrypt.example/lista", '<!doctype html><title>x</title><div id="root"></div><script src="/a.js"></script>');
    await look(siteId);
    expect(await placeOf(siteId, "zamkniete.example")).toMatchObject({ state: "linked", missedAt: null, checked: { pages: [{ outcome: "unread", why: "robots_refused" }] } });
    expect(await placeOf(siteId, "skrypt.example")).toMatchObject({ state: "linked", missedAt: null, checked: { pages: [{ outcome: "unread", why: "needs_javascript" }] } });
  });

  it("a link to an address of ours that does not work is a dead one, and an ordinary one once the address works", async () => {
    const siteId = await newFirm();
    await added(siteId, "poradnik.example", { reasons: [{ code: "dead", pages: [{ url: "https://poradnik.example/a", to: "https://kowalski.example/stara" }], at }] });
    page("poradnik.example/a", '<a href="https://kowalski.example/stara">Serwis</a>');
    await look(siteId);
    expect(await placeOf(siteId, "poradnik.example")).toMatchObject({ state: "todo", checked: { pages: [{ outcome: "dead_link", to: "https://kowalski.example/stara" }] } });
    page("kowalski.example/stara", "Znów działa");
    await weekLater(siteId);
    await look(siteId);
    expect((await placeOf(siteId, "poradnik.example")).state).toBe("linked");
  });

  it("looks at one place when a person asks, else only at those not seen this week, and not at refused ones", async () => {
    const siteId = await newFirm();
    const [first, , refused] = [await added(siteId, "a.example"), await added(siteId, "b.example"), await added(siteId, "c.example", { state: "dropped", dropReason: "refused" })];
    for (const host of ["a", "b", "c"]) page(`${host}.example/lista`, "Serwis Kowalski");
    await look(siteId, { place: first.id });
    expect([(await placeOf(siteId, "a.example")).checked, (await placeOf(siteId, "b.example")).checked]).toEqual([expect.objectContaining({ pages: [{ url: "https://a.example/lista", outcome: "no_link", names: true }] }), null]);
    const before = (await placeOf(siteId, "a.example")).checked!.at;
    await look(siteId);
    expect((await placeOf(siteId, "a.example")).checked!.at).toBe(before);
    expect((await placeOf(siteId, "b.example")).checked).not.toBeNull();
    expect((await placeOf(siteId, "c.example")).checked).toBeNull();
    await look(siteId, { place: refused.id });
    expect((await placeOf(siteId, "c.example")).checked).not.toBeNull();
  });
});

it("[N.3] the next look is a week after the last one", async () => {
  const siteId = await newFirm();
  await planLinks();
  expect(await db.$count(runPlan, eq(runPlan.siteId, siteId))).toBe(0);
  await added(siteId, "a.example");
  await look(siteId);
  await planLinks();
  const [{ startsAt }] = await db.select().from(runPlan).where(eq(runPlan.siteId, siteId));
  expect(Math.round((startsAt.getTime() - Date.now()) / 86_400_000)).toBeGreaterThanOrEqual(6);
});
