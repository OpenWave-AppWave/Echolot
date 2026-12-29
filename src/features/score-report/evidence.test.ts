import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import pl from "../../../messages/pl.json";
import { evidenceOf } from "./evidence";

const reason = (code: string, details: Record<string, unknown> = {}, evidence = "confirmed") => ({ code, stage: 3, details, evidence, tool: null, measuredAt: "2026-12-24T10:00:00Z", rawResponseId: null });
const said = (code: string, details: Record<string, unknown>) => {
  const { measuredAt, ...found } = evidenceOf([reason(code, details)]) ?? {};
  return measuredAt ? found : null;
};

describe("the evidence of one task", () => {
  it("is the number stored with its own reason", () => {
    expect(said("absent_listings", { hits: 6, of: 14 })).toEqual({ key: "absent_listings", values: { hits: 6, of: 14 } });
    expect(said("phrases_low", { chosen: 20, read: 18, ten: 0, hit: 2 })).toEqual({ key: "phrases_low", values: { hits: 0, of: 18 } });
    expect(said("page_type_mismatch", { judged: 8, phrases: ["a", "b", "c"] })).toEqual({ key: "page_type_mismatch", values: { hits: 3, of: 8 } });
    expect(said("card_low", { points: ["/oferta: 12 / 40"], routes: ["/oferta"] })).toEqual({ key: "card_low", values: { hits: 12, of: 40 } });
    expect(said("reviews_below_median", { reviews: 0, median: 40 })).toEqual({ key: "reviews_below_median", values: { reviews: 0, median: 40 } });
    expect(said("rivals_reviews_faster", { firms: 3 })).toEqual({ key: "rivals_reviews_faster", values: { count: 3 } });
    expect(said("listing_fields", { missing: ["phone", "hours"] })).toEqual({ key: "listing_fields", values: { count: 2 } });
    expect(said("real_bot_access", { bots: ["bingbot", "Googlebot"], refused: 9, requests: 12 })).toEqual({ key: "real_bot_access", values: { count: 2 } });
    expect(said("price_differs", { sides: [{ value: "240 zł" }, { value: "250 zł" }, { value: "240 zł" }] })).toEqual({ key: "versions", values: { count: 2 } });
  });
  it("counts every listing, also two with one name and street", () => {
    expect(said("listing_twice", { listings: ["Serwis Kowalski, Prosta 1", "Serwis Kowalski, Prosta 1"] })).toEqual({ key: "listing_twice", values: { count: 2 } });
  });
  it("counts what the values say and not how they are written, and nothing when a price cannot be read", () => {
    const sides = (...values: string[]) => ({ sides: values.map((value) => ({ value })) });
    expect(said("price_differs", sides("1200 zł", "1 200 zł", "1300 zł"))).toEqual({ key: "versions", values: { count: 2 } });
    expect(said("price_differs", sides("1200 zł", "1300 zł", "do ustalenia"))).toBeNull();
    expect(said("name_differs", sides("Serwis Kowalski", "SERWIS KOWALSKI", "Kowalski AGD"))).toEqual({ key: "versions", values: { count: 2 } });
  });
  it("says when its number was measured", () => {
    expect(evidenceOf([reason("card_low", { points: ["/oferta: 12 / 40"] })])?.measuredAt).toBe("2026-12-24T10:00:00Z");
  });
  it("of a question is how many answers recommend nobody, or how often it is searched for", () => {
    expect(said("question_unanswered", { vacant: { hits: 18, of: 18 }, demand: 320 })).toEqual({ key: "vacant", values: { hits: 18, of: 18 } });
    // Two answers show nothing, and "0 of 18 recommend nobody" is no reason for a task.
    for (const vacant of [null, { hits: 2, of: 2 }, { hits: 0, of: 18 }]) expect(said("question_unanswered", { vacant, demand: 320 })).toEqual({ key: "demand", values: { count: 320 } });
    expect(said("question_unanswered", { vacant: null, demand: null })).toBeNull();
  });
  it("is nothing when nothing was counted for this task", () => {
    expect(evidenceOf([])).toBeNull();
    expect(said("title", { routes: ["/a"] })).toBeNull();
    // Shared by all pages of the finding, so it is not the number of this one.
    expect(said("page_elements", { elements: ["price", "faq"], routes: ["/a"] })).toBeNull();
    for (const [code, details] of [["facts_old", {}], ["facts_old", { hits: 0, of: 0 }], ["phrases_low", { ten: 3 }], ["listing_fields", { missing: [] }], ["card_low", {}], ["price_differs", {}], ["reviews_below_median", { reviews: 3 }]] as const) expect(said(code, details), code).toBeNull();
  });
  it("takes what was measured before a guess, and passes over a reason without a number", () => {
    expect(evidenceOf([reason("name_collision", { hosts: ["example.com"] }, "hypothesis"), reason("title"), reason("firm_confused", { hits: 3, of: 18 })])?.key).toBe("firm_confused");
  });
});

it("every sentence of the evidence has at most eight words in both languages", () => {
  expect(Object.keys(en.tasks.proof)).toEqual(Object.keys(pl.tasks.proof));
  for (const [locale, messages] of [["en", en], ["pl", pl]] as const) {
    const t = createTranslator({ locale, messages }) as (key: string, values: Record<string, number>) => string;
    for (const key of Object.keys(en.tasks.proof))
      for (const count of [1, 3, 18]) {
        const text = t(`tasks.proof.${key}`, { hits: count, of: 40, count, reviews: count, median: 40 });
        expect(text).not.toContain("tasks.proof");
        expect(text.split(/\s+/).length, text).toBeLessThanOrEqual(8);
      }
  }
});
