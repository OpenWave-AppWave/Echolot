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
  it("finds a web address in plain words, and an e-mail address that the firm did not give", () => {
    const add = (more: string) => codes({ ...text, body: `${text.body} ${more}` });
    expect(add("Zobacz https://zly.example/x.")).toEqual([["bare_link", "https://zly.example/x"]]);
    expect(add("Zobacz _www.zly.example_ i ola@zly.example.")).toEqual([["bare_link", "www.zly.example"], ["mail", "ola@zly.example"]]);
    expect(codes({ ...text, title: "Cennik: www.zly.example" })).toEqual([["bare_link", "www.zly.example"]]);
    // Another reader may see another address in it, also when it begins with one of ours.
    for (const one of ['https://pralki.example"@zly.example', "xhttps://pralki.example/#https://zly.example", "www.pralki.example/cennik"]) expect(add(one).map(([code]) => code), one).toEqual(["bare_link"]);
    expect(add("/#a@zly.example")).toEqual([["mail", "/#a@zly.example"]]);
    expect(add("[www](/cennik)")).toEqual([]);
    for (const one of ["//zly.example/x", "/\\zly.example", "http:zly.example"]) expect(add(one), one).toEqual([["bare_link", one]]);
    for (const one of ["[x](//zly.example)", "[x](/\\zly.example)", "[x](http:zly.example)", "[x](zly.example)", "<a href=//zly.example>x</a>"]) expect(codes({ ...text, description: one }).map(([code]) => code), one).toContain("bare_link");
    const mail = { asks: [{ key: "case", answer: "Klientka z pralką za 900 zł napisała na biuro@pralki.example.", isUnknown: false }] };
    for (const one of ["biuro@pralki.example_@zly.example", "biuro@pralki.example.@zly.example"]) expect(codes({ ...text, body: `${text.body} ${one}` }, mail), one).toEqual([["mail", one]]);
    expect(codes({ ...text, body: `${text.body} Napisz (**biuro@pralki.example**), odpiszemy.` }, mail)).toEqual([]);
    expect(codes({ ...text, body: `${text.body} Napisz: biuro@pralki.example.` }, { asks: [{ key: "case", answer: "Klientka z pralką za 900 zł napisała na biuro@pralki.example.", isUnknown: false }] })).toEqual([]);
    const from = performance.now();
    add("a".repeat(60_000));
    add("a@".repeat(30_000));
    expect(performance.now() - from).toBeLessThan(2000);
  });
  it("keeps what the reading holds against this very text until a person vouches for it", () => {
    const sentence = "Pralki starszej niż dziesięć lat zwykle nie naprawiamy.";
    const reading = { of: hashOf(text, known), at: "2026-12-29T00:00:00Z", claims: [{ sentence, why: "no_source" as const }, { sentence: "Tego zdania nie ma.", why: "no_source" as const }] };
    expect(codes(text, { reading })).toEqual([["no_source", sentence]]);
    expect(codes(text, { reading, vouched: [{ sentence, by: "Ewa", at: "2026-12-29T00:00:00Z" }] })).toEqual([]);
    const read = { ...known, reading };
    expect(isRead(text, read)).toBe(true);
    expect(isRead({ ...text, title: "Inny" }, read)).toBe(false);
    const source = { id: "s", url: "https://a.example", quote: "Zwykle nie warto.", state: "found" as const, at: "2026-12-28T00:00:00Z" };
    const held = { ...known, sources: [source] };
    const later = (more: Partial<Known>) => isRead(text, { ...held, reading: { ...reading, of: hashOf(text, held) }, ...more }, new Date("2026-12-29"));
    expect(later({})).toBe(true);
    expect(later({ sources: [{ ...source, at: "2026-12-01T00:00:00Z" }] })).toBe(false);
    // What the text rested on is gone or says something else.
    expect(later({ sources: [] })).toBe(false);
    expect(later({ asks: [{ key: "case", answer: "Inny przypadek.", isUnknown: false }] })).toBe(false);
    expect(later({ facts: known.facts.slice(1) })).toBe(false);
  });
  it("says that a fact of the text ended", () => {
    expect(codes(text, { isLapsed: true })).toEqual([["fact_ended", ""]]);
    expect(factsIn(text, known.facts)).toEqual(["f1"]);
    // One of two numbers is enough, and words may stand there in another order.
    expect(factsIn({ ...text, description: "", body: "Naprawa od 200 zł. Na części dajemy gwarancję." }, [...known.facts, { id: "f3", type: "terms", subject: null, value: "Gwarancja na części i robociznę" }])).toEqual(["f1", "f3"]);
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

it("[B.7] a corrected text is there only when the page says all that is new and nothing that was removed", () => {
  const old = { title: "Ile kosztuje naprawa?", body: "Naprawa pralki kosztuje od 200 do 450 zł. Dojazd kosztuje 50 zł. Zawsze oddajemy pieniądze. Termin ustalamy przez telefon." };
  const page = ({ title, body }: typeof old) => `Menu ${title} ${body} Stopka`;
  const now = { ...old, body: old.body.replace("kosztuje 50 zł", "kosztuje 80 zł").replace(" Zawsze oddajemy pieniądze.", "") };
  expect(heldAgainst(now, page(old), old)).toMatchObject({ isSame: true, differs: ["Dojazd kosztuje 80 zł.", "Dojazd kosztuje 50 zł.", "Zawsze oddajemy pieniądze."] });
  expect(heldAgainst(now, page(now), old)).toEqual({ isSame: true, differs: [] });
  expect(heldAgainst({ ...old, title: "Cena naprawy pralki" }, page(old), old).differs).toEqual(["Cena naprawy pralki", "Ile kosztuje naprawa?"]);
  // The first time a short sentence counts only with its number.
  expect(heldAgainst(now, page(old)).differs).toEqual(["Dojazd kosztuje 80 zł."]);
});
