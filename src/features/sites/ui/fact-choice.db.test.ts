import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { fact, page, site } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { factsOf } from "../recognition/facts";
import { type Picked, storePick } from "./fact-choice";

const member = vi.hoisted(() => ({ id: "" }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: member.id } }) }));

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const today = new Date().toISOString().slice(0, 10);
const price = { type: "price" as const, subject: "Audit" };
const open = async (siteId: string) => (await factsOf(siteId)).map(({ value, source }) => [value, source]);

it("ends the other versions on every page, and keeps them in the history", async () => {
  member.id = await newMember();
  const { id } = await newSite("example.com");
  const pages = await db.insert(page).values(["/", "/cennik", "/kontakt"].map((address) => ({ siteId: id, address }))).returning();
  const rows = await db.insert(fact).values(["240 zł", "300 zł", "300 zł"].map((value, i) => ({ siteId: id, ...price, value, source: "site" as const, quote: value, pageId: pages[i].id, confirmedAt: new Date() }))).returning();
  const choice: Picked = { ...price, confirmed: true, today, values: [{ value: "240 zł", page: "/", factIds: [rows[0].id] }, { value: "300 zł", page: "/cennik", factIds: [rows[1].id, rows[2].id] }] };

  // The second id of the same words is already ended by the first, and that is no error.
  expect(await storePick(id, choice, "240 zł", "Chosen")).toEqual({ ok: true });
  expect(await open(id)).toEqual([["240 zł", "site"]]);
  expect(await db.select().from(fact).where(eq(fact.siteId, id))).toHaveLength(3);
  // Pressed once more on an old page: nothing is left to end, and it says so.
  expect(await storePick(id, choice, "240 zł", "Chosen")).toEqual({ ok: false, error: "fact_changed" });
});

it("never ends both versions when two people pick the opposite ones", async () => {
  member.id = await newMember();
  const { id } = await newSite("example.com");
  const rows = await db.insert(fact).values(["240 zł", "300 zł"].map((value) => ({ siteId: id, ...price, value, source: "owner" as const, reference: "a call", sourceDate: today, confirmedAt: new Date() }))).returning();
  const choice: Picked = { ...price, confirmed: true, today, values: rows.map((one) => ({ value: one.value, page: null, factIds: [one.id] })) };

  const results = await Promise.all([storePick(id, choice, "240 zł", "Chosen"), storePick(id, choice, "300 zł", "Chosen")]);
  expect(results.filter(({ ok }) => ok)).toHaveLength(1);
  expect(await open(id)).toHaveLength(1);
  // The page of the one who was late still shows both.
  const [[kept]] = await open(id);
  expect(await storePick(id, choice, kept === "240 zł" ? "300 zł" : "240 zł", "Chosen")).toEqual({ ok: false, error: "fact_changed" });
  expect(await open(id)).toEqual([[kept, "owner"]]);
});

it("adds the owner's word when only the website says the versions", async () => {
  member.id = await newMember();
  const { id } = await newSite("example.com");
  const choice: Picked = { ...price, confirmed: false, today, values: [{ value: "240 zł", page: "/", factIds: [] }, { value: "300 zł", page: "/cennik", factIds: [] }] };

  expect(await storePick(id, choice, "300 zł", "Chosen on the task page")).toEqual({ ok: true });
  expect((await factsOf(id))[0]).toMatchObject({ ...price, value: "300 zł", source: "owner", reference: "Chosen on the task page", sourceDate: today, confirmedBy: member.id });
});
