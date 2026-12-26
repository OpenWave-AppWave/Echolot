import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { fact, firm, page, run, site, user } from "@/platform/db/schema";
import { nextStep } from "@/platform/runs/path";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { addSite } from "./add-site";
import type { Competition } from "./competitors";
import { addFact, closeFact, confirmFact, registerOf } from "./facts";
import { confirmProfile, type ProfileInput, profileOf } from "./profile";
import { propose } from "./proposal";

const data = await startFake();
vi.stubEnv("DATAFORSEO_TEST_URL", data.url);
vi.stubEnv("WEBSITES_TEST_URL", data.url);
vi.stubEnv("DATAFORSEO_LOGIN", FAKE_LOGIN.login);
vi.stubEnv("DATAFORSEO_PASSWORD", FAKE_LOGIN.password);
const MEMBER = "profile-member";
beforeEach(async () => {
  await db.delete(site);
  await db.insert(user).values({ id: MEMBER, name: "Member", email: "profile-member@example.com" }).onConflictDoNothing();
});
afterAll(async () => {
  await data.close();
  await db.$client.end();
});
let members = 0;
const add = (typed: string, member = `m${++members}`) => addSite(null, member, typed);
const siteOf = async (host: string) => (await db.select().from(site).where(eq(site.host, host)))[0];

describe("[W0.1] adding a site", () => {
  it("stores one site however its address is written, with nothing but the address known", async () => {
    const first = await add("http://www.kowalski.example/");
    expect(first).toMatchObject({ ok: true, known: false });
    const id = first.ok && first.siteId;
    for (const other of ["kowalski.example", "HTTPS://KOWALSKI.example", " www.kowalski.example/ "]) expect(await add(other)).toEqual({ ok: true, siteId: id, known: true });
    expect(await db.$count(site)).toBe(1);
    expect(await siteOf("kowalski.example")).toMatchObject({ brand: null, country: null, language: null, confirmedAt: null, status: "setup", typedAddress: null });
  });
  it("two members who add the same site at once get the same one", async () => {
    const both = await Promise.all([add("kowalski.example"), add("kowalski.example")]);
    expect(new Set(both.map((one) => one.ok && one.siteId)).size).toBe(1);
  });
  it("follows a redirect to another domain and remembers what was typed", async () => {
    await add("stary.example");
    expect(await siteOf("kowalski.example")).toMatchObject({ typedAddress: "stary.example", displayUrl: "https://www.kowalski.example/" });
  });
  it("goes on with a website that refuses or is broken, and refuses what is no public website", async () => {
    expect(await add("brama.example")).toMatchObject({ ok: true });
    expect(await add("zgubiona.example")).toMatchObject({ ok: true });
    for (const typed of ["localhost", "10.0.0.1", "ftp://a.example", "a b", "https://user:pass@a.example"]) expect(await add(typed)).toEqual({ ok: false, error: "address_invalid" });
    expect(await db.$count(site)).toBe(2);
  });
  it("keeps a language version as a site of its own", async () => {
    await add("kowalski.example/en");
    expect(await siteOf("kowalski.example")).toMatchObject({ basePath: "/en", displayUrl: "https://kowalski.example/en" });
    expect(await add("kowalski.example")).toMatchObject({ known: false });
  });
  it("a member adds up to 20 an hour", async () => {
    for (let i = 0; i < 20; i++) expect((await add(`nowhere-${i}.example`, "busy")).ok).toBe(true);
    expect(await add("nowhere-21.example", "busy")).toEqual({ ok: false, error: "too_many_attempts" });
  });
});

const INPUT: ProfileInput = { brand: "Serwis Kowalski", brandVariants: ["Kowalski"], businessType: "local_service", country: "PL", language: "pl", city: "Kraków", cityCode: null, services: ["Naprawa"], pages: ["/", "/oferta", "https://www.kowalski.example/cennik"], platform: "other", voice: "we", gender: "feminine", firms: [] };
async function siteWith(searches: Competition["searches"] = [], locationCode = 9000002) {
  const result = await add("kowalski.example");
  if (!result.ok) throw new Error(result.error);
  const { siteId } = result;
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "recognition", status: "done" }).returning();
  await db.transaction((tx) => propose(tx, { siteId, runId }, "competitors", { market: { country: "PL", language: "pl", locationCode, city: "Kraków" }, asks: { brand: null, queries: [], countryCode: 2616 }, searches, shared: null }));
  return { siteId, runId };
}
const firms = (count: number) => [{ query: "a", organic: Array.from({ length: count }, (_, i) => ({ host: `firm-${i}.example`, rank: i + 1 })), maps: [] }];
const active = (siteId: string) => db.select().from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until)));

describe("confirming the profile", () => {
  it("[E.1] [E.2] [F0.3] needs only brand, country and language; the next step is then the questions", async () => {
    const { siteId } = await siteWith();
    expect(nextStep({ ...(await siteOf("kowalski.example")), questionsApproved: false, dataSettled: false })).toEqual({ key: "site", number: 1, of: 4 });
    expect(await confirmProfile(siteId, MEMBER, { ...INPUT, brandVariants: [], businessType: null, city: "", services: [], pages: [], platform: null, voice: null, gender: null })).toEqual({ ok: true, otherMarket: false });
    const saved = await siteOf("kowalski.example");
    expect(saved).toMatchObject({ brand: "Serwis Kowalski", city: null, locationCode: null, timeZone: "Europe/Warsaw", confirmedBy: MEMBER, status: "setup" });
    expect(nextStep({ ...saved, questionsApproved: false, dataSettled: false })).toEqual({ key: "data", number: 2, of: 4 });
    expect(nextStep({ ...saved, questionsApproved: false, dataSettled: true })).toEqual({ key: "questions", number: 3, of: 4 });
    expect(nextStep({ ...saved, questionsApproved: true, dataSettled: false })).toEqual({ key: "audit", number: 4, of: 4 });
  });
  it("[W0.2] [F0.3] stores the city of the list, the pages of this website and a gender only for somebody who says I", async () => {
    const { siteId } = await siteWith();
    expect(await confirmProfile(siteId, MEMBER, INPUT)).toMatchObject({ ok: true });
    expect(await siteOf("kowalski.example")).toMatchObject({ city: "Kraków", locationCode: 9000002, voice: "we", gender: null });
    const pages = await db.select().from(page).where(and(eq(page.siteId, siteId), eq(page.studied, true)));
    expect(pages.map(({ address, kind }) => [address, kind]).sort()).toEqual([["/", "home"], ["/cennik", "pricing"], ["/oferta", "offer"]]);
    expect(await confirmProfile(siteId, MEMBER, { ...INPUT, pages: ["https://other.example/x"] })).toEqual({ ok: false, error: "pages_elsewhere" });
    expect(await confirmProfile(siteId, MEMBER, { ...INPUT, pages: Array.from({ length: 8 }, (_, i) => `/p${i}`) })).toEqual({ ok: false, error: "pages_too_many" });
  });
  it("asks which city when several carry the name, and says when none does", async () => {
    const { siteId } = await siteWith();
    const several = await confirmProfile(siteId, MEMBER, { ...INPUT, city: "Dąbrówka" });
    expect(several).toMatchObject({ ok: false, error: "city_several", cities: [{ region: "Masovian Voivodeship" }, { region: "Podlaskie Voivodeship" }] });
    expect(await confirmProfile(siteId, MEMBER, { ...INPUT, city: "Dąbrówka", cityCode: 9000006 })).toMatchObject({ ok: true });
    expect(await siteOf("kowalski.example")).toMatchObject({ locationCode: 9000006 });
    expect(await confirmProfile(siteId, MEMBER, { ...INPUT, city: "Atlantyda" })).toEqual({ ok: false, error: "city_unknown" });
  });
  it("[U.4] ticks no proposed firm for the member", async () => {
    const { siteId } = await siteWith(firms(3));
    const profile = (await profileOf(siteId))!;
    expect(profile.firms).toHaveLength(3);
    expect(profile.values.firms).toEqual([]);
  });
  it("[W0.3] keeps the chosen firms with their counts, takes none that was not seen, and closes one that is taken off", async () => {
    const { siteId } = await siteWith(firms(3));
    await confirmProfile(siteId, MEMBER, { ...INPUT, firms: ["firm-0.example", "firm-1.example", "invented.example"] });
    expect((await active(siteId)).map(({ host, reason }) => [host, JSON.parse(reason).searches])).toEqual([["firm-0.example", 1], ["firm-1.example", 1]]);
    await confirmProfile(siteId, MEMBER, { ...INPUT, firms: ["firm-1.example"] });
    expect((await active(siteId)).map(({ host }) => host)).toEqual(["firm-1.example"]);
    expect(await db.$count(firm, eq(firm.siteId, siteId))).toBe(2);
    expect((await profileOf(siteId))!.firms.map(({ key, active: on }) => [key, on])).toEqual([["firm-1.example", true], ["firm-0.example", false], ["firm-2.example", false]]);
  });
  it("does not keep firms that were read for another market", async () => {
    const { siteId } = await siteWith(firms(2));
    expect(await confirmProfile(siteId, MEMBER, { ...INPUT, city: "Warsaw", firms: ["firm-0.example"] })).toEqual({ ok: true, otherMarket: true });
    expect(await active(siteId)).toEqual([]);
  });
  it("a new proposal changes nothing that was confirmed", async () => {
    const { siteId, runId } = await siteWith();
    await confirmProfile(siteId, MEMBER, INPUT);
    await db.transaction((tx) => propose(tx, { siteId, runId }, "profile", { brand: "Other", fullName: null, variants: [], businessType: "ecommerce", country: "DE", language: "de", city: null, cityEnglish: null, otherCities: [], services: [], voice: null, gender: null }));
    expect((await profileOf(siteId))!.values).toMatchObject({ brand: "Serwis Kowalski", country: "PL", businessType: "local_service" });
  });
});

it("[F0.1] [C1] what the owner says is a confirmed fact with its source and date; a fact that ended stays in the history", async () => {
  const { siteId } = await siteWith();
  await addFact(siteId, MEMBER, { type: "price", subject: "", value: "200 zł", source: "owner", reference: "email", sourceDate: "2026-12-20" });
  const { facts, questions } = await registerOf(siteId);
  expect(facts).toMatchObject([{ subject: null, value: "200 zł", source: "owner", reference: "email", confirmedBy: MEMBER, addresses: [] }]);
  expect(questions.find(({ key }) => key === "prices")?.state).not.toBe("answered");
  expect(await confirmFact(siteId, MEMBER, facts[0].id)).toEqual({ ok: false, error: "fact_changed" });
  expect(await closeFact(crypto.randomUUID(), facts[0].id)).toEqual({ ok: false, error: "fact_changed" });
  expect(await closeFact(siteId, facts[0].id)).toEqual({ ok: true });
  expect((await registerOf(siteId)).facts).toEqual([]);
  expect(await db.$count(fact, eq(fact.siteId, siteId))).toBe(1);
  expect(await addFact(crypto.randomUUID(), MEMBER, { type: "price", subject: "", value: "1", source: "owner", reference: "x", sourceDate: "2026-12-20" })).toEqual({ ok: false, error: "site_gone" });
});
