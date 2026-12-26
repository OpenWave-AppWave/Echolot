import { describe, expect, it } from "vitest";
import { type Claim, checkedClaims, checkedProfile, factKey, inStructuredData, numbersLeft } from "./claims";
import { type Competition, competitorsOf } from "./competitors";
import { contradictions, dataDiffers, OWNER_QUESTIONS, ownerQuestions, type RegisterFact, stillDiffers } from "./register";
import { hoursIn, priceIn, timeIn } from "@/lib/terms";
import { sentencesOf } from "@/lib/text";
import { isPortal } from "@/lib/portals";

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

it("[W1.2] a value that is the end of a longer number is another value, also in a phone", () => {
  const page = "Logo od 1 200 zł netto.\nRealizacja 4,5 dni\nZadzwoń: +48 123 456 789";
  const kept = (type: Claim["type"], value: string, quote: string) => checkedClaims([claim({ type, value, quote, subject: null })], page).kept.length;
  expect([kept("price", "200 zł", "Logo od 1 200 zł netto."), kept("timeline", "5 dni", "Realizacja 4,5 dni"), kept("phone", "+48 123 456 7", "Zadzwoń: +48 123 456 789")]).toEqual([0, 0, 0]);
  expect(checkedClaims([claim({ type: "price", subject: null, value: "3 500 zł", quote: "Konsultacje 3 500 zł" })], "Konsultacje 3\n500 zł").kept).toEqual([]);
  expect([kept("price", "1 200 zł", "Logo od 1 200 zł netto."), kept("timeline", "4,5 dni", "Realizacja 4,5 dni"), kept("phone", "123456789", "Zadzwoń: +48 123 456 789")]).toEqual([1, 1, 1]);
});

it("says whether the structured data repeats a fact, looking where such a fact belongs", () => {
  const data = [{ telephone: "+48123456789", name: "Logo", offers: { price: 1 } }, { price: "1200.00" }, { position: 3, ratingValue: "5" }];
  const said = (type: Claim["type"], value: string) => inStructuredData(data)({ type, value });
  expect([said("phone", "+48 123 456 789"), said("price", "od 1 200 zł"), said("service", "Logo")]).toEqual([true, true, true]);
  expect([said("price", "3400 zł"), said("address", "Krakow"), said("number", "3"), said("timeline", "5 dni"), said("price", "5 zł")]).toEqual([false, false, false, false, false]);
});

let ids = 0;
const fact = (values: Partial<RegisterFact>): RegisterFact => ({ id: String(++ids), type: "price", subject: "Logo", value: "1200 zł", quote: `${values.subject ?? "Logo"} ${values.value ?? "1200 zł"}`, source: "site", address: "/", confirmedAt: null, ...values });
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
  it("read net and gross of one sentence apart, and know the terms of a price that repeats another", () => {
    const quote = "Logo 1200 zł netto (1476 zł brutto)";
    expect(codes({ value: "1200 zł netto", quote }, { value: "1476 zł brutto", quote: `${quote}.`, address: "/a" }, { value: "od 1200 zł", address: "/cennik" })).toEqual([]);
  });
  it("tell a price from a range, and an amount from what it is for", () => {
    expect(codes({ value: "od 200 zł brutto" }, { value: "200-400 zł brutto", address: "/cennik" })).toEqual([]);
    expect(codes({ value: "od 200 zł" }, { value: "300 zł", address: "/cennik" })).toEqual(["price_to_check"]);
    expect(codes({ value: "od 200 zł" }, { value: "od 250 zł", address: "/cennik" })).toEqual(["price_differs"]);
    expect(codes({ value: "50 zł/m2" }, { value: "50 zł za m²", address: "/cennik" })).toEqual([]);
  });
  it("are not two rows of one table, each with its own variant", () => {
    const rows = [{ subject: "Strzyżenie", value: "120 zł", quote: "Strzyżenie krótkie | 120 zł" }, { subject: "Strzyżenie", value: "160 zł", quote: "Strzyżenie długie | 160 zł" }];
    expect(codes(...rows)).toEqual([]);
    expect(codes(rows[0], { ...rows[1], address: "/b" })).toEqual(["price_to_check"]);
  });
  it("compare times with their unit", () => {
    const time = (...values: string[]) => codes(...values.map((value) => ({ type: "timeline" as const, value })));
    expect([time("5 dni", "7 dni"), time("5 dni", "5 tygodni")]).toEqual([["time_differs"], ["time_differs"]]);
    expect([time("2 tygodnie", "14 dni"), time("do 3 tygodni", "2 tygodnie"), time("10 dni roboczych", "2 tygodnie"), time("5", "7 dni")]).toEqual([[], [], [], []]);
    expect([timeIn("5-7 dni"), timeIn("2011 roku"), timeIn("tydzień")?.low]).toEqual([{ unit: 1, low: 5, high: 7 }, null, 7]);
  });
  it("do not compare a time or price they do not understand", () => {
    const pair = (type: "timeline" | "price", ...values: string[]) => codes(...values.map((value, i) => ({ type, value, address: `/${i}` })));
    for (const [a, b] of [["dwa tygodnie", "2 tygodnie"], ["two weeks", "2 weeks"], ["pół roku", "6 miesięcy"], ["kilka dni", "3 dni"], ["1 h 30 min", "90 min"], ["1 godz. 30 min", "1,5 godziny"], ["1h30", "90 min"], ["od 3 dni do 2 tygodni", "10 dni"], ["ponad 2 tygodnie", "3 tygodnie"]]) expect(pair("timeline", a, b), a).toEqual([]);
    expect(pair("timeline", "1 godzina 30 minut", "2 godziny 30 minut")).toEqual(["time_differs"]);
    for (const [a, b] of [["2 tys. zł", "2000 zł"], ["5k PLN", "5000 zł"], ["około 200 zł", "210 zł"], ["1000 zł netto (1230 zł brutto)", "1000 zł netto"], ["200 zł (60 min)", "200 zł"]]) expect(pair("price", a, b), a).toEqual([]);
    expect(pair("price", "ponad 200 zł", "300 zł")).toEqual(["price_to_check"]);
    expect(codes({ value: "200 zł", quote: "Logo od 200 zł" }, { value: "300 zł", quote: "Logo 300 zł", address: "/b" })).toEqual(["price_to_check"]);
  });
  it("do not take variants of one service for two answers, wherever the variant is named", () => {
    const rows = (type: "timeline" | "price", ...quotes: [string, string][]) => codes(...quotes.map(([quote, value]) => ({ type, subject: "Strzyżenie", value, quote })));
    expect(rows("price", ["Męskie strzyżenie 80 zł", "80 zł"], ["Damskie strzyżenie 120 zł", "120 zł"])).toEqual([]);
    expect(rows("price", ["Mini 300 zł", "300 zł"], ["Standard 600 zł", "600 zł"])).toEqual([]);
    expect(rows("price", ["300 zł", "300 zł"], ["600 zł", "600 zł"])).toEqual(["price_to_check"]);
    expect(rows("timeline", ["Strzyżenie krótkie | 45 min", "45 min"], ["Strzyżenie długie | 60 min", "60 min"])).toEqual([]);
    expect(rows("timeline", ["Strzyżenie trwa 45 min, z modelowaniem 60 min", "45 min"], ["Strzyżenie trwa 45 min, z modelowaniem 60 min", "60 min"])).toEqual([]);
  });
  it("compare opening hours day by day", () => {
    const hours = (...values: (string | [string, string])[]) => codes(...values.map((one) => ({ type: "hours" as const, subject: Array.isArray(one) ? one[0] : null, value: Array.isArray(one) ? one[1] : one })));
    expect([hours("pn-pt 9-17", "pn.–pt. 9:00–17:00"), hours("pn-pt 9-17", "sob. 10-14"), hours(["Sobota", "10-14"], ["pn-pt", "9-17"]), hours("Mon-Fri 9 am - 5 pm", "pn-pt 9-17")]).toEqual([[], [], [], []]);
    expect([hours("pn-pt 9-17", "pn-pt 8-16"), hours("pn-sob 9-17", "sobota nieczynne")]).toEqual([["hours_differ"], ["hours_differ"]]);
    expect([hours("9-17 pn-pt, sob nieczynne", "pn-pt 9-17, sob nieczynne"), hoursIn("9-17 pn-pt, sob nieczynne")]).toEqual([[], null]);
    expect([...hoursIn("9-17 pn, śr")!.keys()].sort()).toEqual([0, 2]);
  });
  it("are two spellings of the name", () => {
    expect(codes({ type: "name", subject: null, value: "AppWave" }, { type: "name", subject: null, value: "App Wave" })).toEqual(["name_differs"]);
  });
  it("are figures of the structured data that the page does not show", () => {
    const facts = [fact({}), fact({ type: "phone", subject: null, value: "+48 123 456 789" })];
    expect(dataDiffers([{ telephone: "123456789", name: "Logo", offers: [{ price: "1200.00", priceCurrency: "PLN" }] }], facts)).toEqual([]);
    expect(dataDiffers([{ telephone: "987654321", name: "Logo", offers: [{ price: 900, priceCurrency: "PLN" }] }], facts).map(({ code, said }) => [code, said])).toEqual([["phone_differs", "987654321"], ["price_differs", "900 PLN"]]);
  });
  it("[U.4] one price in several spellings is no contradiction", () => {
    for (const value of ["2 000-15 000 zł", "od 2 do 15 tys. zł", "2 000,00-15 000,00 złotych"]) expect(codes({ value: "od 2000 do 15 000 zł" }, { value, address: "/cennik" }), value).toEqual([]);
    expect(codes({ value: "2–15 tys. zł" }, { value: "5 000-20 000 zł", address: "/cennik" })).toEqual(["price_differs"]);
  });
  it("[U.5] a stored price contradiction that older code saw in one price is one no longer", () => {
    const held = (value: string, address: string, pageId = address) => ({ ...fact({ value, address }), pageId });
    const still = (code: string, facts: ReturnType<typeof held>[], said: string[] = []) => stillDiffers(code, { subject: "Logo", sides: [...facts.map(({ id, value }) => ({ factId: id, value })), ...said.map((value) => ({ factId: null, value }))] }, facts);
    expect(still("price_differs", [held("od 600 do 1,4 tys. zł", "/"), held("600-1400 zł", "/cennik")])).toBe(false);
    expect(still("price_differs", [held("200 zł", "/"), held("250 zł", "/cennik")])).toBe(true);
    expect(still("data_price_differs", [held("2k-15k PLN", "/")], ["2000 PLN"])).toBe(false);
    expect(still("data_price_differs", [held("2k-15k PLN", "/")], ["4000 PLN"])).toBe(true);
    expect(still("time_differs", [])).toBe(true);
  });
  it("prices are read with their terms", () => expect(priceIn("od 100 do 150 zł/h netto")).toEqual({ amounts: ["100", "150"], low: 100, high: 150, currency: "PLN", tax: "net", per: "hour" }));
});

describe("[C2] [F0.2] [W1.4] the questions to the owner", () => {
  it("are at least 12, in the order of the source, with what the site says already", () => {
    const list = ownerQuestions([{ type: "price", subject: "Logo", value: "1200 zł" }], true);
    expect(list.length).toBeGreaterThanOrEqual(12);
    expect(list.slice(0, 12).map(({ key }) => key)).toEqual(["name", "services", "prices", "time", "area", "difference", "refusals", "clients", "education", "contact", "reviews", "profiles"]);
    expect(list.find(({ key }) => key === "prices")).toEqual({ key: "prices", state: "answered", values: ["Logo: 1200 zł"], more: 0, missing: [] });
    expect(list.find(({ key }) => key === "time")?.state).toBe("not_found");
    expect(OWNER_QUESTIONS.map(([key]) => key)).toEqual(expect.arrayContaining(["process", "terms"]));
  });
  it("know a price that only its sentence tells, what is missing of the contact, and how much more there is", () => {
    const said = (values: { type: RegisterFact["type"]; value: string }[], question: string) => ownerQuestions(values.map((one) => ({ subject: null, ...one })), true).find(({ key }) => key === question);
    expect(said([{ type: "number", value: "Dojazd 40 zł" }], "prices")).toMatchObject({ state: "answered", values: ["Dojazd 40 zł"] });
    expect(said([{ type: "phone", value: "1" }], "contact")).toMatchObject({ state: "answered", missing: ["email", "hours", "address"] });
    expect(said(Array.from({ length: 9 }, (_, i) => ({ type: "service" as const, value: `s${i}` })), "services")).toMatchObject({ more: 3 });
  });
  it("a page that was not read is not a page that says nothing", () => {
    expect(ownerQuestions([], false).find(({ key }) => key === "prices")?.state).toBe("not_checked");
  });
});

describe("[W0.3] competitors", () => {
  const search = (query: string, organic: string[], maps: { host: string | null; name: string; cid: string | null }[] = []): Competition["searches"][number] => ({ query, organic: organic.map((host, i) => ({ host, rank: i + 1 })), maps });
  const market = { country: "PL", language: "pl", locationCode: 1, city: null };
  const asks = { brand: null, queries: [], countryCode: 1 };
  const own = { host: "ours.example", names: ["Nasza Firma"], cids: ["77"] };
  it("come from the results, with their counts, without portals and the site itself, 5 at most", () => {
    const found = competitorsOf({ market, asks, searches: [search("a", ["www.rywal.example", "facebook.com", "blog.ours.example", "inny.example"], [{ host: "rywal.example", name: "Rywal", cid: "1" }, { host: null, name: "Bez strony", cid: "2" }]), search("b", ["rywal.example", "c.example", "d.example", "e.example", "f.example", "oferteo.pl"])], shared: [{ host: "inny.example", phrases: 9 }] }, own);
    expect(found).toHaveLength(5);
    expect(found[0]).toEqual({ host: "rywal.example", name: "Rywal", cid: "1", searches: 2, asked: 2, maps: 1, mapsAsked: 2, bestRank: 1, phrases: null });
    expect(found[1]).toMatchObject({ host: "inny.example", phrases: 9 });
    expect(JSON.stringify(found)).not.toMatch(/facebook|oferteo|ours/);
  });
  it("are not the site itself, whose listing names no website; one that names a portal is a firm of its own", () => {
    const maps = [{ host: null, name: "NASZA FIRMA", cid: "1" }, { host: null, name: "Inna nazwa", cid: "77" }, { host: "facebook.com", name: "Rywal", cid: "3" }];
    const found = competitorsOf({ market, asks, searches: [search("a", [], maps), { query: "b", organic: [], maps: null }], shared: null }, own);
    expect(found).toMatchObject([{ host: null, name: "Rywal", cid: "3", maps: 1, mapsAsked: 1, asked: 2 }]);
  });
  it("none is fine", () => expect(competitorsOf({ market, asks, searches: [], shared: null }, own)).toEqual([]));
  it("portals are known under every ending", () => expect(["pl.wikipedia.org", "google.com.pl", "x.com", "uk.gov.pl", "wp.firma.example", "googler.example"].map(isPortal)).toEqual([true, true, true, true, false, false]));
});
