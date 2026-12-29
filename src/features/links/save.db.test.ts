import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { place, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { SAID, type Said, savePlace } from "./save";

beforeEach(async () => void (await db.delete(site)));
afterAll(() => db.$client.end());

const said = (more: Partial<Said> = {}) => SAID.parse({ state: null, dropReason: null, note: "", nextOn: "", pageUrl: "", isPaid: false, draft: null, ...more });
async function start(more: Partial<typeof place.$inferInsert> = {}) {
  const by = await newMember();
  const { id: siteId } = await newSite("kowalski.example", {});
  const [{ id }] = await db.insert(place).values({ siteId, host: "portal.example", ...more }).returning();
  const now = async () => (await db.select().from(place).where(eq(place.id, id)))[0];
  const isStale = async () => (await db.select({ at: site.correctedAt }).from(site).where(eq(site.id, siteId)))[0].at !== null;
  return { by, siteId, id, now, isStale, save: (more: Partial<Said>) => savePlace(siteId, id, by, said(more)) };
}

it("[N.3] what a person says is kept with who said it, and a refusal has a reason", async () => {
  const { save, now, by } = await start();
  expect(await save({ state: "sent", nextOn: "2027-01-15", note: " zadzwonić " })).toEqual({ ok: true });
  expect(await now()).toMatchObject({ state: "sent", nextOn: "2027-01-15", note: "zadzwonić", changedById: by });
  expect(await save({ state: "dropped" })).toEqual({ ok: false, error: "link_reason_missing" });
  expect(await save({ state: "dropped", dropReason: "refused" })).toEqual({ ok: true });
  expect(await save({ state: "todo", dropReason: "refused" })).toEqual({ ok: true });
  expect(await now()).toMatchObject({ state: "todo", dropReason: null });
});

it("[N.3] nobody can say that there is a link, and a note leaves what the app saw", async () => {
  expect(SAID.safeParse({ ...said(), nextOn: "", note: "", pageUrl: "", state: "linked" }).success).toBe(false);
  const { save, now } = await start({ state: "linked" });
  await save({ note: "dobry kontakt" });
  expect(await now()).toMatchObject({ state: "linked", note: "dobry kontakt", changedById: null });
});

it("[N.3] the page to look at is one of the same website", async () => {
  const { save, now, siteId, by } = await start();
  for (const pageUrl of ["https://inna.example/a", "http://127.0.0.1/", "javascript:alert(1)", "portal.example/a"]) expect(await save({ pageUrl }), pageUrl).toEqual({ ok: false, error: "link_page_elsewhere" });
  expect(await save({ pageUrl: "https://www.portal.example/firmy" })).toEqual({ ok: true });
  expect((await now()).pageUrl).toBe("https://www.portal.example/firmy");
  const other = await newSite("inna.example", {});
  expect(await savePlace(other.id, (await now()).id, by, said())).toEqual({ ok: false, error: "link_place_gone" });
  expect(siteId).not.toBe(other.id);
});

it("[N.5] the mark of a paid link counts the tasks again, a note does not", async () => {
  const { save, isStale } = await start({ state: "linked" });
  await save({ note: "x" });
  expect(await isStale()).toBe(false);
  await save({ isPaid: true });
  expect(await isStale()).toBe(true);
});
