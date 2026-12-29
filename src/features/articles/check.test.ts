import { describe, expect, it } from "vitest";
import { factsIn, findingsOf, hashOf, hasExperience, heldAgainst, isAnswered, isRead, type Known, type Text } from "./check";

const text: Text = { title: "Ile kosztuje naprawa pralki?", description: "Naprawa kosztuje od 200 do 450 zł.", body: "Naprawa pralki kosztuje od 200 do 450 zł. Zobacz [cennik](/cennik).\n\n## Kiedy nie warto\n\nPralki starszej niż dziesięć lat zwykle nie naprawiamy." };
const known: Known = {
  question: "Ile kosztuje naprawa pralki?",
  facts: [{ id: "f1", type: "price", subject: "Naprawa pralki", value: "200-450 zł" }, { id: "f2", type: "price", subject: "Dojazd", value: "50 zł" }],
  asks: [{ key: "case", answer: "Klientka przyszła z pralką za 900 zł.", isUnknown: false }],
  sources: [], pages: ["/", "/cennik"], own: [{ host: "pralki.example", basePath: "" }], vouched: [], reading: null, isLapsed: false,
};
const codes = (one: Text, more: Partial<Known> = {}) => findingsOf(one, { ...known, ...more }).map(({ code, about, numbers }) => [code, numbers?.join() ?? about]);

describe("[B.4] the check of an article", () => {
  it("lets through what the facts, the answers and the question hold", () => {
    expect(codes(text)).toEqual([]);
    expect(codes({ ...text, body: `${text.body} Jej pralka kosztowała 900 zł.` })).toEqual([]);
  });
  it("finds a number written by hand that nothing holds, also in the title and the description", () => {
    expect(codes({ ...text, body: `${text.body} Robimy to w 3 dni.` })).toEqual([["number", "3"]]);
    expect(codes({ ...text, title: "Naprawa pralki za 99 zł" })).toEqual([["number", "99"]]);
    expect(codes({ ...text, description: "Mamy 5000 klientów." })).toEqual([["number", "5000"]]);
  });
  it("takes a number of a source only when its sentence stood there", () => {
    const source = { id: "s", url: "https://urzad.example/raport", quote: "Pralka działa średnio 11 lat.", at: new Date().toISOString() };
    const more = { ...text, body: `${text.body} Pralka działa średnio [11 lat](https://urzad.example/raport).` };
    expect(codes(more, { sources: [{ ...source, state: "found" }] })).toEqual([]);
    expect(codes(more, { sources: [{ ...source, state: "missing" }] })).toEqual([["number", "11"], ["source_missing", source.url]]);
    expect(codes(more)).toEqual([["number", "11"], ["link", source.url]]);
  });
  it("finds a link to a page of ours that nobody knows", () => {
    expect(codes({ ...text, body: `${text.body} [Kontakt](/kontakt-2)` })).toEqual([["link", "/kontakt-2"]]);
    expect(codes({ ...text, body: `${text.body} [Cennik](https://pralki.example/cennik/)` })).toEqual([]);
  });
  it("keeps what the reading holds against this very text until a person vouches for it", () => {
    const sentence = "Pralki starszej niż dziesięć lat zwykle nie naprawiamy.";
    const reading = { of: hashOf(text), at: "2026-12-29T00:00:00Z", claims: [{ sentence, why: "no_source" as const }, { sentence: "Tego zdania nie ma.", why: "no_source" as const }] };
    expect(codes(text, { reading })).toEqual([["no_source", sentence]]);
    expect(codes(text, { reading, vouched: [{ sentence, by: "Ewa", at: "2026-12-29T00:00:00Z" }] })).toEqual([]);
    expect(isRead(text, { reading, sources: [] })).toBe(true);
    expect(isRead({ ...text, title: "Inny" }, { reading, sources: [] })).toBe(false);
    expect(isRead(text, { reading, sources: [{ id: "s", url: "https://a.example", quote: "x", state: "found", at: "2026-12-01T00:00:00Z" }] }, new Date("2026-12-29"))).toBe(false);
  });
  it("says that a fact of the text ended", () => {
    expect(codes(text, { isLapsed: true })).toEqual([["fact_ended", ""]]);
    expect(factsIn(text, known.facts)).toEqual(["f1"]);
  });
});

it("[B.2] without own experience nothing is ready to be written", () => {
  expect(hasExperience([{ key: "case", answer: null, isUnknown: true }])).toBe(false);
  expect(hasExperience(known.asks)).toBe(true);
  expect(isAnswered([{ key: "prices", answer: null, isUnknown: false }, ...known.asks])).toBe(false);
  expect(isAnswered([{ key: "prices", answer: null, isUnknown: true }, ...known.asks])).toBe(true);
});

it("[B.7] knows the text on a page, and the sentences that were changed there", () => {
  const page = "Menu Ile kosztuje naprawa pralki? Naprawa pralki kosztuje od 200 do 450 zł. Zobacz cennik . Kiedy nie warto. Pralki starszej niż dziesięć lat zwykle nie naprawiamy. Stopka";
  expect(heldAgainst(text, page)).toMatchObject({ isSame: true, differs: [] });
  expect(heldAgainst(text, page.replace("dziesięć", "osiem"))).toMatchObject({ isSame: false, differs: ["Pralki starszej niż dziesięć lat zwykle nie naprawiamy."] });
  expect(heldAgainst(text, "Zupełnie inna strona")).toMatchObject({ isSame: false });
});
