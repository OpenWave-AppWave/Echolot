import { and, eq, isNull } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { firm, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { addDomain, addFirm, refuseFirm, removeDomain } from "./firms";
import { confirmProfile, type ProfileInput } from "./profile";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const confirmed = async (host = "example.com") => (await newSite(host, { confirmedAt: new Date(), confirmedBy: await newMember() })).id;
const listed = (siteId: string) => db.select().from(firm).where(and(eq(firm.siteId, siteId), isNull(firm.until))).orderBy(firm.since);
const error = (code: string) => ({ ok: false, error: code });

it("[J.1] a member adds a firm by its address; one that is no public website, is ours, a portal or there already is refused", async () => {
  const siteId = await confirmed();
  expect(await addFirm(siteId, "https://www.Rywal.example/oferta?x=1", { name: "Rywal Kawa" })).toEqual({ ok: true });
  expect(await addFirm(siteId, "drugi.example")).toEqual({ ok: true });
  expect((await listed(siteId)).map(({ name, host }) => [name, host])).toEqual([["Rywal Kawa", "rywal.example"], ["drugi.example", "drugi.example"]]);
  for (const typed of ["127.0.0.1", "http://[::1]/", "localhost", "https://trzeci.example:8443", "https://jan:tajne@trzeci.example", "ftp://trzeci.example"]) expect(await addFirm(siteId, typed), typed).toEqual(error("address_invalid"));
  for (const typed of ["example.com", "sklep.example.com"]) expect(await addFirm(siteId, typed), typed).toEqual(error("firm_own"));
  expect(await addFirm(siteId, "https://www.facebook.com/rywal")).toEqual(error("firm_portal"));
  expect(await addFirm(siteId, "rywal.example")).toEqual(error("firm_known"));
  expect(await addFirm((await newSite("example.org")).id, "rywal.example")).toEqual(error("site_gone"));
});

it("[J.1] five at most, also when two members add at the same time; a swap takes the place of one, whose history stays", async () => {
  const siteId = await confirmed();
  await Promise.all(Array.from({ length: 7 }, (_, i) => addFirm(siteId, `firma-${i}.example`)));
  const before = await listed(siteId);
  expect(before).toHaveLength(5);
  expect(await addFirm(siteId, "nowy.example")).toEqual(error("firms_full"));
  expect(await addFirm(siteId, "nowy.example", { instead: before[0].id })).toEqual({ ok: true });
  expect((await listed(siteId)).map(({ host }) => host)).toEqual([...before.slice(1).map(({ host }) => host), "nowy.example"]);
  expect((await db.select().from(firm).where(eq(firm.id, before[0].id)))[0].until).not.toBeNull();
  // It has left already, so nobody can be put in its place again.
  expect(await addFirm(siteId, "inny.example", { instead: before[0].id })).toEqual(error("firm_gone"));
});

it("[J.1] a second website belongs to one firm of this site, and can be taken off", async () => {
  const siteId = await confirmed();
  await addFirm(siteId, "rywal.example");
  const [{ id }] = await listed(siteId);
  expect(await addDomain(siteId, id, "rywal-kawa.example")).toEqual({ ok: true });
  expect(await addDomain(siteId, id, "rywal-kawa.example")).toEqual(error("firm_known"));
  expect(await addFirm(siteId, "rywal-kawa.example")).toEqual(error("firm_known"));
  expect(await addDomain(await confirmed("example.org"), id, "obcy.example")).toEqual(error("firm_gone"));
  expect((await listed(siteId))[0].alsoHosts).toEqual(["rywal-kawa.example"]);
  await removeDomain(siteId, id, "rywal-kawa.example");
  expect((await listed(siteId))[0].alsoHosts).toEqual([]);
});

it("[J.1] 'not now' keeps the proposal away and changes no firm; what is older than 90 days is forgotten", async () => {
  const siteId = await confirmed();
  await db.update(site).set({ swapRefused: [{ key: "dawny.example", at: "2025-01-01T00:00:00.000Z" }] }).where(eq(site.id, siteId));
  await refuseFirm(siteId, "nowy.example");
  await refuseFirm(siteId, "nowy.example");
  expect((await db.select({ refused: site.swapRefused }).from(site).where(eq(site.id, siteId)))[0].refused).toMatchObject([{ key: "nowy.example" }]);
  expect(await db.select().from(firm)).toEqual([]);
});

it("[J.1] a profile that was open while a firm was added does not take it off", async () => {
  const siteId = await confirmed();
  await addFirm(siteId, "rywal.example");
  await addFirm(siteId, "drugi.example");
  const input: ProfileInput = { brand: "Serwis Kowalski", brandVariants: [], businessType: null, country: "PL", language: "pl", city: "", cityCode: null, services: [], pages: [], platform: null, voice: null, gender: null, firms: [], seen: ["rywal.example"] };
  await confirmProfile(siteId, await newMember(), input);
  expect((await listed(siteId)).map(({ host }) => host)).toEqual(["drugi.example"]);
});
