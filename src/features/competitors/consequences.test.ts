import { expect, it } from "vitest";
import { CHANGE_KINDS } from "@/platform/db/rivals";
import { consequenceOf, haveOf, topicOf } from "./consequences";
import type { Found, Page, Topic } from "./types";

const topic = (id: string, question: string, more: Partial<Topic> = {}): Topic => ({ id, question, phrases: [], service: null, state: "no", pageId: null, ...more });
const page = (title: string | null, more: Partial<Page> = {}): Page => ({ url: "https://example.com/x", title, headings: [], amounts: [], terms: [], types: [], ...more });
const SCALE = topic("scale", "Jak odkamienić ekspres do kawy?", { phrases: ["odkamienianie ekspresu"] });
const PRICE = topic("price", "Ile kosztuje naprawa ekspresu?", { phrases: ["naprawa ekspresu cennik", "naprawa ekspresu"], state: "partly" });
const change = (kind: Found["kind"], more: Partial<Found> = {}): Found => ({ kind, firmIds: ["a"], at: null, url: "https://rywal.example/x", before: null, after: "x", ...more });

it("[J.5] a page is about the question whose words all stand in its title or first heading, and of several about the one that says most", () => {
  expect(topicOf(page("Odkamienianie ekspresów krok po kroku"), [PRICE, SCALE])?.id).toBe("scale");
  expect(topicOf(page(null, { headings: ["Naprawa ekspresów: cennik", "Odkamienianie ekspresu"] }), [SCALE, PRICE])?.id).toBe("price");
  expect(topicOf(page("Ekspresy do biura"), [PRICE, SCALE])).toBeNull();
  // Half of the words in the title and half in the heading is two subjects.
  expect(topicOf(page("Ekspresy", { headings: ["Odkamienianie"] }), [SCALE])).toBeNull();
  // One word is about everything.
  expect(topicOf(page("Serwis ekspresów"), [topic("s", "Co to jest serwis?", { phrases: ["serwis"] })])).toBeNull();
  expect(topicOf(undefined, [SCALE])).toBeNull();
});

it("[J.5] every kind of change has one consequence of the closed list, and most have none", () => {
  const no = { scale: { price: false, term: false }, price: { price: false, term: false } };
  const about = { price: page("Naprawa ekspresu"), scale: page("Odkamienianie ekspresu") };
  const goes = (found: Found, have: Parameters<typeof consequenceOf>[2] = no, topics = [PRICE, SCALE]) => {
    const { consequence, topicId } = consequenceOf(found, topics, have);
    return topicId ? `${consequence} ${topicId}` : consequence;
  };
  expect(goes(change("new_page", { page: about.scale }))).toBe("topic scale");
  // A part of an answer is not "no page answers it".
  expect(goes(change("new_page", { page: about.price }))).toBe("inform");
  expect(goes(change("new_page", { page: about.scale }), no, [{ ...SCALE, state: null }])).toBe("inform");
  for (const kind of ["price", "term"] as const) {
    expect(goes(change(kind, { page: about.price }))).toBe("our_page price");
    // A price that only changed did not appear.
    expect(goes(change(kind, { page: about.price, before: "100 pln" }))).toBe("inform");
    expect(goes(change(kind, { page: about.price, after: null, before: "100 pln" }))).toBe("inform");
    for (const known of [true, null]) expect(goes(change(kind, { page: about.price }), { price: { price: known, term: known } })).toBe("inform");
    expect(goes(change(kind, { page: about.price }), {})).toBe("inform");
  }
  for (const kind of CHANGE_KINDS.filter((one) => !["new_page", "price", "term"].includes(one))) expect(goes(change(kind, { page: about.scale })), kind).toBe("inform");
  // What the page said is not stored with the change.
  expect(consequenceOf(change("title", { page: about.scale }), [SCALE], no)).not.toHaveProperty("page");
});

it("[J.5] our page has no price only when every page about the question was read and the register is silent", () => {
  const empty = { isBuilt: true, facts: [] };
  const priced = page("Naprawa ekspresu", { amounts: ["200 pln"] });
  const bare = page("Naprawa ekspresu");
  const of = (pages: { id: string; page: Page | null }[], register: Parameters<typeof haveOf>[2] = empty, more: Partial<Topic> = {}) => haveOf([{ ...PRICE, service: "Naprawa ekspresu", ...more }], pages, register).price;
  expect(of([{ id: "1", page: bare }])).toEqual({ price: false, term: false });
  expect(of([{ id: "1", page: priced }])).toEqual({ price: true, term: false });
  expect(of([{ id: "1", page: bare }], { isBuilt: true, facts: [{ type: "price", subject: "naprawa ekspresów" }] })).toEqual({ price: true, term: false });
  expect(of([{ id: "1", page: bare }], { isBuilt: true, facts: [{ type: "price", subject: "Wynajem ekspresów" }] })).toEqual({ price: false, term: false });
  const unknown = { price: null, term: null };
  expect(of([{ id: "1", page: bare }], { isBuilt: false, facts: [] })).toEqual(unknown);
  expect(of([])).toEqual(unknown);
  expect(of([{ id: "1", page: page("Kontakt") }])).toEqual(unknown);
  expect(of([{ id: "1", page: bare }, { id: "2", page: null }])).toEqual(unknown);
  // The page that holds the answer decides alone.
  expect(of([{ id: "1", page: priced }, { id: "2", page: page("Kontakt") }], empty, { pageId: "2" })).toEqual({ price: false, term: false });
  expect(of([{ id: "1", page: bare }], empty, { pageId: "2" })).toEqual(unknown);
});
