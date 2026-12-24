import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { phrase, question, questionSet, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { buyingPhrases } from "./buying-phrases";

beforeEach(async () => void (await db.delete(site)));
afterAll(() => db.$client.end());

const months = (volume: number) => Array.from({ length: 12 }, (_, i) => ({ year: 2026, month: i + 1, volume }));
async function firmWith(rows: Partial<typeof phrase.$inferInsert>[], sources: string[] = []) {
  const by = await newMember();
  const { id: siteId } = await newSite(`${by}.example`, { brand: "Serwis Kowalski", confirmedAt: new Date(), confirmedBy: by, city: "Kraków", services: ["naprawa ekspresu", "przegląd ekspresu"] });
  if (rows.length) await db.insert(phrase).values(rows.map((one) => ({ siteId, country: "PL", language: "pl", origin: "idea" as const, text: "", months: [], ...one })));
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  for (const [i, source] of sources.entries()) await db.insert(question).values({ ...(await asked(siteId, set.id, i + 1, `Pytanie ${i}`)), basket: "buying", sourceText: source });
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  return siteId;
}

it("[W4b] takes the phrases of the approved buying questions first, then the ones most in demand", async () => {
  const siteId = await firmWith([
    { text: "serwis ekspresów", intent: "commercial", months: months(10) }, { text: "wymiana uszczelek", intent: "transactional", months: months(900) },
    { text: "jak odkamienić ekspres", intent: "informational", months: months(5000) }, { text: "serwis kowalski opinie", intent: "commercial", months: months(800) },
    { text: "ekspres allegro", intent: "navigational", months: months(700) }, { text: "tanie części", intent: "commercial", months: [] },
  ], ["Serwis ekspresów"]);
  expect(await buyingPhrases(siteId)).toEqual(["serwis ekspresów", "wymiana uszczelek", "naprawa ekspresu", "naprawa ekspresu kraków", "przegląd ekspresu", "przegląd ekspresu kraków"]);
});

it("[F2.2] gives at most 12, each search once", async () => {
  const siteId = await firmWith([{ text: "naprawy ekspresu", intent: "commercial", months: months(999) }, ...Array.from({ length: 20 }, (_, i) => ({ text: `serwis model ${i}`, intent: "commercial", months: months(100 + i) }))]);
  const found = await buyingPhrases(siteId);
  expect(found).toHaveLength(12);
  expect(found.slice(0, 2)).toEqual(["naprawy ekspresu", "serwis model 19"]);
  expect(found).not.toContain("naprawa ekspresu");
});

it("without a confirmed profile there is nothing to ask", async () => {
  const { id } = await newSite("nikt.example");
  expect(await buyingPhrases(id)).toEqual([]);
});
