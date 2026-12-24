import { describe, expect, it } from "vitest";
import { type Claim, checkedClaims, checkedProfile, factKey, inStructuredData, numbersLeft } from "./claims";
import { type Competition, competitorsOf, isPortal } from "./competitors";
import { contradictions, dataDiffers, OWNER_QUESTIONS, ownerQuestions, priceIn, type RegisterFact } from "./register";
import { sentencesOf } from "./text";

const PAGE = "Serwis Kowalski\nLogo\nLogo od 1 200 zł netto.\nZadzwoń: +48 123 456 789\nPracujemy od 2011 roku.\nNaprawiliśmy 3 400 ekspresów i 12 młynków.";
const claim = (values: Partial<Claim>): Claim => ({ type: "price", subject: "Logo", value: "od 1 200 zł netto", quote: "Logo od 1 200 zł netto.", ...values });

describe("[W1.2] what the model says about a page", () => {
  it("is kept with its sentence, however the signs are written", () => {
    expect(checkedClaims([claim({ quote: "Logo od 1\u00a0200 zł netto." }), claim({ type: "phone", subject: null, value: "+48123456789", quote: "Zadzwoń: +48 123 456 789" })], PAGE)).toEqual({ kept: [claim({}), claim({ type: "phone", subject: null, value: "+48123456789", quote: "Zadzwoń: +48 123 456 789" })], dropped: 0 });
  });
  it("is dropped and counted when the sentence is not there, or is there with another value", () => {
    const wrong = [claim({ quote: "Logo od 1000 zł netto.", value: "1000 zł" }), claim({ value: "od 1000 zł netto" }), claim({ type: "phone", value: "+48 999 999 999", quote: "Zadzwoń: +48 123 456 789" }), claim({ type: "person", value: "Jan Nowak", quote: "Serwis Kowalski" }), claim({ value: " ", quote: " " })];
    expect(checkedClaims(wrong, PAGE)).toEqual({ kept: [], dropped: wrong.length });
  });
  it("loses a subject the page does not name, and is stored once", () => {
    expect(checkedClaims([claim({ subject: "Strona WWW" }), claim({ subject: "Strona WWW" })], PAGE).kept).toEqual([claim({ subject: null })]);
    expect(factKey(claim({}))).toBe(factKey(claim({ subject: "LOGO", quote: "x" })));
  });
});

it("[W1.6] every number of a page is in the register: code adds the sentences the model left out", () => {
  const { kept } = checkedClaims([claim({}), claim({ type: "number", subject: null, value: "3 400 ekspresów", quote: "Naprawiliśmy 3 400 ekspresów" })], PAGE);
  const added = numbersLeft(sentencesOf(PAGE), kept);
  expect(added.map(({ quote }) => quote)).toEqual(["Zadzwoń: +48 123 456 789", "Pracujemy od 2011 roku.", "Naprawiliśmy 3 400 ekspresów i 12 młynków."]);
  expect(numbersLeft(sentencesOf(PAGE), [...kept, ...added])).toEqual([]);
  const table = Array.from({ length: 400 }, (_, i) => `poz ${i}`).join(" ");
  const rows = numbersLeft([table], []);
  expect(Math.max(...rows.map(({ quote }) => quote.length))).toBeLessThanOrEqual(600);
  expect(numbersLeft([table], rows)).toEqual([]);
});

it("the profile holds only names the pages say; the rest is a proposal without them", () => {
  const profile = { brand: "Serwis Kowalski", fullName: "Kowalski sp. z o.o.", variants: ["Kowalski", "Kowalscy", "Serwis Kowalski"], businessType: "local_service", country: "pl", language: "PL", city: "Kraków", cityEnglish: "Krakow", otherCities: [], services: ["Logo", "Sklep"], voice: "we", gender: null } as const;
  expect(checkedProfile({ ...profile, variants: [...profile.variants], otherCities: [], services: [...profile.services] }, PAGE)).toMatchObject({ brand: "Serwis Kowalski", fullName: null, variants: ["Kowalski"], country: "PL", language: "pl", city: null, cityEnglish: null, services: ["Logo"] });
});

it("says whether the structured data repeats a fact", () => {
  const data = [{ telephone: "+48123456789", name: "Logo", offers: { price: 1 } }, { price: "1200.00" }];
  expect([inStructuredData("+48 123 456 789", data), inStructuredData("od 1 200 zł", data), inStructuredData("Logo", data), inStructuredData("3400", data), inStructuredData("Krakow", data)]).toEqual([true, true, true, false, false]);
});

let ids = 0;
const fact = (values: Partial<RegisterFact>): RegisterFact => ({ id: String(++ids), type: "price", subject: "Logo", value: "1200 zł", quote: null, source: "site", address: "/", confirmedAt: null, ...values });
const codes = (...facts: Partial<RegisterFact>[]) => contradictions(facts.map(fact)).map(({ code }) => code);

describe("[W1.3] contradictions", () => {
  it("are two prices of one thing under the same terms", () => {
    expect(codes({ value: "1200 zł" }, { value: "1500 zł", address: "/cennik" })).toEqual(["price_differs"]);
    expect(codes({ value: "1200 zł" }, { value: "1 200,00 PLN", address: "/cennik" })).toEqual([]);
  });
  it("are not net against gross, another currency, another period, another thing or two rows of one table", () => {
    expect(codes({ value: "1200 zł netto" }, { value: "1476 zł brutto" })).toEqual([]);
    expect(codes({ value: "1200 zł" }, { value: "300 EUR" })).toEqual([]);
    expect(codes({ value: "100 zł/h" }, { value: "3000 zł miesięcznie" })).toEqual([]);
    expect(codes({ value: "1200 zł" }, { subject: "Strona", value: "5000 zł" })).toEqual([]);
    expect(codes({ value: "1200 zł", quote: "S 1200 zł M 1500 zł" }, { value: "1500 zł", quote: "S 1200 zł M 1500 zł" })).toEqual([]);
    expect(codes({ subject: null, value: "1200 zł" }, { subject: null, value: "1500 zł" })).toEqual([]);
  });
  it("are for a person to look at when one side does not say its terms", () => {
    expect(codes({ value: "1200 zł netto" }, { value: "1500 zł" })).toEqual(["price_to_check"]);
  });
  it("are also two times, two opening hours and two spellings of the name", () => {
    expect(codes({ type: "timeline", value: "5 dni" }, { type: "timeline", value: "7 dni" })).toEqual(["time_differs"]);
    expect(codes({ type: "hours", subject: null, value: "pn-pt 9-17" }, { type: "hours", subject: null, value: "pn.–pt. 9–17" })).toEqual([]);
    expect(codes({ type: "hours", subject: null, value: "pn-pt 9-17" }, { type: "hours", subject: null, value: "pn-pt 8-16" })).toEqual(["hours_differ"]);
    expect(codes({ type: "name", subject: null, value: "AppWave" }, { type: "name", subject: null, value: "App Wave" })).toEqual(["name_differs"]);
  });
  it("are figures of the structured data that the page does not show", () => {
    const facts = [fact({}), fact({ type: "phone", subject: null, value: "+48 123 456 789" })];
    expect(dataDiffers([{ telephone: "123456789", name: "Logo", offers: [{ price: "1200.00", priceCurrency: "PLN" }] }], facts)).toEqual([]);
    expect(dataDiffers([{ telephone: "987654321", name: "Logo", offers: [{ price: 900, priceCurrency: "PLN" }] }], facts).map(({ code, said }) => [code, said])).toEqual([["phone_differs", "987654321"], ["price_differs", "900 PLN"]]);
  });
  it("prices are read with their terms", () => expect(priceIn("od 100 do 150 zł/h netto")).toEqual({ amounts: "100-150", currency: "PLN", tax: "net", per: "hour" }));
});

describe("[C2] [F0.2] [W1.4] the questions to the owner", () => {
  it("are at least 12, in the order of the source, with what the site says already", () => {
    const list = ownerQuestions([{ type: "price", subject: "Logo", value: "1200 zł", confirmedAt: null }], true);
    expect(list.length).toBeGreaterThanOrEqual(12);
    expect(list.slice(0, 12).map(({ key }) => key)).toEqual(["name", "services", "prices", "time", "area", "difference", "refusals", "clients", "education", "contact", "reviews", "profiles"]);
    expect(list.find(({ key }) => key === "prices")).toEqual({ key: "prices", state: "answered", values: ["Logo: 1200 zł"] });
    expect(list.find(({ key }) => key === "time")?.state).toBe("not_found");
    expect(OWNER_QUESTIONS.map(([key]) => key)).toEqual(expect.arrayContaining(["process", "terms"]));
  });
  it("a page that was not read is not a page that says nothing", () => {
    expect(ownerQuestions([], false).find(({ key }) => key === "prices")?.state).toBe("not_checked");
  });
});

describe("[W0.3] competitors", () => {
  const search = (query: string, organic: string[], maps: { host: string | null; name: string; cid: string | null }[] = []): Competition["searches"][number] => ({ query, organic: organic.map((host, i) => ({ host, rank: i + 1 })), maps });
  const market = { country: "PL", language: "pl", locationCode: 1, city: null };
  it("come from the results, with their counts, without portals and the site itself, 5 at most", () => {
    const found = competitorsOf({ market, searches: [search("a", ["www.rywal.example", "facebook.com", "blog.ours.example", "inny.example"], [{ host: "rywal.example", name: "Rywal", cid: "1" }, { host: null, name: "Bez strony", cid: "2" }]), search("b", ["rywal.example", "c.example", "d.example", "e.example", "f.example", "oferteo.pl"])], shared: [{ host: "inny.example", phrases: 9 }] }, "ours.example");
    expect(found).toHaveLength(5);
    expect(found[0]).toEqual({ host: "rywal.example", name: "Rywal", cid: "1", searches: 2, asked: 2, maps: 1, bestRank: 1, phrases: null });
    expect(found[1]).toMatchObject({ host: "inny.example", phrases: 9 });
    expect(JSON.stringify(found)).not.toMatch(/facebook|oferteo|ours/);
  });
  it("none is fine", () => expect(competitorsOf({ market, searches: [], shared: null }, "ours.example")).toEqual([]));
  it("portals are known under every ending", () => expect(["pl.wikipedia.org", "google.com.pl", "x.com", "uk.gov.pl", "wp.firma.example", "googler.example"].map(isPortal)).toEqual([true, true, true, true, false, false]));
});
