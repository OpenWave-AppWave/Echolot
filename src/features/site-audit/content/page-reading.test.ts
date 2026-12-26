import { amountsSaid, notOnPage, pagePrices } from "./prices";
import { featuresOf } from "./checks";
import { dataOf } from "./data";
import { describe, expect, it } from "vitest";
import { documentsOf, whereSaid } from "./held";
import { type About, holdsFact, opensSection, readingOf } from "./page-reading";
import { contentOf } from "./walk";

const ABOUT: About = {
  language: "pl", services: ["Naprawa ekspresów"], city: "Kraków", phones: ["+48 600 100 200"],
  register: [
    { id: "price", type: "price", subject: "Naprawa ekspresów", value: "od 200 zł", isKnown: true },
    { id: "time", type: "time", subject: "Naprawa ekspresów", value: "2 dni robocze", isKnown: true },
    { id: "other", type: "price", subject: "Serwis młynków", value: "90 zł", isKnown: true },
    { id: "loose", type: "number", subject: null, value: "Obsłużyliśmy 1200 klientów.", isKnown: false },
  ],
};
const read = (body: string, { head = "<title>Naprawa ekspresów w Krakowie</title>", description = null as string | null, about = ABOUT } = {}) => readingOf(`<!doctype html><html lang="pl"><head>${head}</head><body>${body}</body></html>`, about, { description, h1: 1 });

describe("readingOf", () => {
  it("knows a price of the register and of the data in another spelling", () => {
    const about: About = { ...ABOUT, register: [{ id: "price", type: "price", subject: "Naprawa ekspresów", value: "2 000-15 000 zł", isKnown: true }] };
    const data = { "@type": "Service", name: "Naprawa ekspresów", offers: { "@type": "AggregateOffer", lowPrice: 2000, highPrice: 15000, priceCurrency: "PLN" } };
    for (const price of ["2–15 tys. zł", "od 2 tys. do 15 tys. zł", "od 2 do 15 tysięcy złotych"]) {
      const found = read(`<h1>Naprawa ekspresów</h1><p>Naprawa ekspresów kosztuje ${price}.</p>`, { about, head: `<title>Naprawa ekspresów</title><script type="application/ld+json">${JSON.stringify(data)}</script>` });
      expect(found.facts, price).toEqual({ here: ["price"], missing: { count: 0, examples: [] } });
      expect(found.elements.find(({ key }) => key === "price")!.state).toBe("present");
      expect(found.offers.map(({ state }) => state)).toEqual(["agree"]);
      expect(found.unregistered.count).toBe(0);
    }
  });
  it("[F1.4] tells which facts of the register stand on the page and which of its service do not", () => {
    expect(read("<h1>Naprawa ekspresów</h1><p>Naprawa kosztuje od 200 zł.</p>").facts).toEqual({ here: ["price"], missing: { count: 1, examples: [{ id: "time", type: "time", value: "2 dni robocze" }] } });
  });
  it("[F4.4] describes a title and a description without calling them wrong", () => {
    const found = read("<h1>Oferta</h1>", { description: "Naprawa ekspresów od 200 zł" });
    expect(found.titleHas).toEqual({ length: 28, service: true, city: false, number: false });
    expect(found.descriptionHas).toEqual({ length: 27, service: true, city: false, number: true });
  });
  it("[F4.5] lists sentences with a number nobody confirmed, also one that code only collected", () => {
    expect(read("<p>Naprawa kosztuje od 200 zł.</p><p>Obsłużyliśmy 1200 klientów.</p><p>Zadzwoń pod 600 100 200 już dziś.</p>").unregistered).toEqual({ count: 1, examples: ["Obsłużyliśmy 1200 klientów."] });
  });
  it("[W6.2] finds the price, the questions, the title and the contact by itself", () => {
    const states = (body: string) => Object.fromEntries(read(body).elements.map(({ key, state }) => [key, state]));
    expect(states('<p>Naprawa od 200 zł.</p><h3>Ile to trwa?</h3><p>2 dni.</p><h3>Czy dojeżdżacie?</h3><p>Tak.</p><a href="mailto:a@example.com">Napisz</a>')).toEqual({ price: "present", faq: "present", title: "present", description: "missing", contact: "present" });
    expect(states('<a href="/cennik.pdf">Cennik</a><p>Zapraszamy.</p>')).toMatchObject({ price: "broken", faq: "missing", contact: "missing" });
  });
  it("[F7.3] holds the price of the data against the page, with the sentence", () => {
    const data = (price: string) => `<title>Oferta</title><script type="application/ld+json">{"@type":"Service","name":"Naprawa ekspresów","offers":{"@type":"Offer","price":"${price}","priceCurrency":"PLN"}}</script>`;
    const [offer] = read("<h2>Naprawa ekspresów</h2><p>Naprawa ekspresów kosztuje 200 zł.</p>", { head: data("250") }).offers;
    expect(offer).toMatchObject({ state: "differs", page: { sentence: "Naprawa ekspresów kosztuje 200 zł." } });
    expect(read("<h2>Naprawa ekspresów</h2><p>Naprawa ekspresów kosztuje od 200 zł.</p>", { head: data("200") }).offers[0].state).toBe("agree");
  });
  it("[A.AP] sees questions and a rating that only the structured data have", () => {
    const head = '<title>Oferta</title><script type="application/ld+json">[{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Ile to kosztuje w Krakowie?","acceptedAnswer":{"@type":"Answer","text":"200"}}]},{"@type":"LocalBusiness","aggregateRating":{"@type":"AggregateRating","ratingValue":"4.9","reviewCount":"87"}}]</script>';
    expect(read("<p>Zapraszamy do serwisu.</p>", { head })).toMatchObject({ faqUnseen: ["Ile to kosztuje w Krakowie?"], ratingUnseen: true });
    expect(read("<h3>Ile to kosztuje w Krakowie?</h3><p>200 zł. Ocena 4,9 z 87 opinii.</p>", { head })).toMatchObject({ faqUnseen: [], ratingUnseen: false });
  });
  it("gives two pages that differ only by the city the same marks", () => {
    const page = (city: string) => read(`<p>Naprawiamy ekspresy w mieście ${city} od lat.</p><p>Koszt podajemy przed naprawą.</p>`).shape;
    expect(page("Kraków")).toEqual(page("Gdynia"));
  });
  it("does not judge the spelling of a language it does not know", () => {
    expect(readingOf('<html lang="cs"><body><p>Nejlepší servis - rychle.</p></body></html>', { ...ABOUT, language: null }, { description: null, h1: 0 })).toMatchObject({ language: "cs", marks: null, praise: null });
  });
});

describe("[T.2] an answer of the website", () => {
  const blocks = (body: string) => contentOf(`<body>${body}</body>`).blocks;
  it("opens its section or is buried", () => {
    const page = blocks("<h2>Cena</h2><p>Naprawa kosztuje 200 zł.</p><p>Drugi akapit tekstu.</p><p>Czas naprawy to 2 dni.</p>");
    expect(opensSection(page, "Naprawa kosztuje 200 zł.")).toBe(true);
    expect(opensSection(page, "Czas naprawy to 2 dni.")).toBe(false);
    expect(opensSection(page, "Tego tu nie ma wcale.")).toBe(false);
  });
  it("holds a fact", () => {
    expect(["Naprawa trwa 2 dni.", "Tak, dojeżdżamy.", "Dojeżdżamy do Wieliczki."].map(holdsFact)).toEqual([true, true, true]);
    expect(holdsFact("Podchodzimy do klienta indywidualnie.")).toBe(false);
  });
});

describe("[X.3] a wrong statement on the own pages", () => {
  const { blocks } = contentOf("<body><h2>Przegląd</h2><p>Przegląd kosztuje 120 zł.</p><h2>Naprawa ekspresów</h2><p>Cena od 150 zł.</p><p>Zadzwoń: 600 100 200.</p></body>");
  const said = (type: string, value: string, subject: string | null) => whereSaid(blocks, { type, value, subject });
  it("is named when the service stands beside it, and a question when it does not", () => {
    // The same amount said another way is a place to look at.
    expect(said("price", "150 zł", "Naprawa ekspresów")).toEqual({ sentence: "Cena od 150 zł.", named: false });
    expect(said("price", "od 150 zł", "Naprawa ekspresów")).toEqual({ sentence: "Cena od 150 zł.", named: true });
    expect(said("price", "120 zł", "Naprawa ekspresów")).toEqual({ sentence: "Przegląd kosztuje 120 zł.", named: false });
  });
  it("takes a number for the firm's own wherever it stands only when it is a phone or an e-mail", () => {
    expect(said("phone", "600 100 200", null)).toMatchObject({ named: true });
    expect(said("number", "600 100 200", null)).toMatchObject({ named: false });
  });
  it("is not looked for when it says too little", () => {
    expect(said("name", "tak", null)).toBeNull();
    expect(said("price", "999 zł", "Naprawa ekspresów")).toBeNull();
  });
});

it("[X.5] names a price list that is only a file or stands behind a login", () => {
  const page = { address: "/oferta", reading: { files: { count: 2, examples: [{ address: "/pobierz/cennik-2026.pdf", text: "Pobierz" }, { address: "/logo.pdf", text: "Logo" }] }, links: [{ address: "/konto", text: "Zaloguj się, aby zobaczyć ceny" }, { address: "/konto", text: "Zaloguj się" }] } };
  expect(documentsOf([page]).map(({ text }) => text)).toEqual(["Pobierz", "Zaloguj się, aby zobaczyć ceny"]);
});

describe("what the review of the measurements asked for", () => {
  const offers = (body: string, data: object) => readingOf(`<html lang="pl"><head><script type="application/ld+json">${JSON.stringify(data)}</script></head><body>${body}</body></html>`, { language: "pl", services: ["Naprawa"], city: null, phones: [], register: [] }, { description: null, h1: 1 }).offers.map(({ state }) => state);
  const offer = (price: string) => ({ "@type": "Offer", name: "Naprawa", price, priceCurrency: "PLN" });
  it("holds a price against the sentence that names the offer before the heading over it", () => {
    expect(offers("<h2>Naprawa</h2><p>Naprawa kosztuje 250 zł.</p><p>Przegląd kosztuje 200 zł.</p>", offer("200"))).toEqual(["differs"]);
  });
  it("does not take a missing bound for the same one", () => expect(offers("<p>Od 300 zł.</p>", offer("200"))).toEqual(["maybe"]));
  it("does not hold a net or an hourly price against one that says neither", () => {
    expect(offers("<p>Naprawa 200 zł netto.</p>", offer("246"))).toEqual(["open"]);
    expect(offers("<p>Naprawa 200 zł/godz.</p>", offer("500"))).toEqual(["open"]);
  });
  it("gives a price the name of its service, never of the firm", () => {
    const names = (data: object) => dataOf([JSON.stringify(data)]).offers.map(({ name }) => name);
    const bare = { "@type": "Offer", price: "1", priceCurrency: "PLN" };
    expect(names({ "@type": "Plumber", name: "Firma", makesOffer: bare })).toEqual([null]);
    expect(names({ "@type": "LocalBusiness", name: "Firma", hasOfferCatalog: { "@type": "OfferCatalog", name: "Usługi", itemListElement: [bare] } })).toEqual([null]);
    expect(names({ "@type": "Service", name: "Naprawa", offers: bare })).toEqual(["Naprawa"]);
    expect(dataOf([JSON.stringify({ "@type": "Plumber", name: "Firma" })]).entity?.type).toBe("Plumber");
  });
  it("keeps a price range, and a price after the word for a person, as figures", () => {
    const of = (body: string) => readingOf(`<html lang="pl"><body>${body}</body></html>`, { language: "pl", services: [], city: null, phones: [], register: [] }, { description: null, h1: 0 });
    for (const text of ["Naprawa pieca kosztuje 150-300 zł.", "Cena 200–300 zł brutto.", "Koszt za os. 120 zł brutto."]) expect(of(`<p>${text}</p>`).figures, text).toBeGreaterThan(0);
    expect(of("<p>Siedziba firmy: 30-001 Kraków, os. Słoneczne 4.</p>").figures).toBe(0);
    // A vague or unusual way of saying an amount still says it.
    expect(of("<p>Naprawa kosztuje około 200 zł.</p>").elements.find(({ key }) => key === "price")!.state).toBe("present");
    expect(of("<p>Naprawa: PLN 200.</p>").elements.find(({ key }) => key === "price")!.state).toBe("present");
  });
  it("counts figures about the offer, not where the firm is, how it is registered or since when", () => {
    const of = (body: string) => readingOf(`<html lang="pl"><body>${body}</body></html>`, { language: "pl", services: [], city: null, phones: [], register: [] }, { description: null, h1: 0 });
    expect(of("<p>Siedziba przy ul. Długa 12/3 w Krakowie.</p><p>Nasz numer NIP 6760000000 i tyle.</p>").figures).toBe(0);
    expect(of("<p>Naprawa trwa zwykle 2 dni.</p>").figures).toBe(1);
    expect(of("<p>Firma istnieje od 2009 roku.</p><p>© 2026 Serwis Przykład.</p>").years).toEqual([]);
    expect(of("<p>Autor: Jan Przykładowy, 12 grudnia 2026</p>").written).toEqual({ author: true, date: true });
  });
});

describe("an amount that is said but is no exact price", () => {
  const of = (body: string) => readingOf(`<html lang="pl"><body>${body}</body></html>`, { language: "pl", services: [], city: null, phones: [], register: [] }, { description: null, h1: 0 });
  it("counts as a price said, for either side of a comparison", () => {
    for (const text of ["Naprawa kosztuje około 200 zł.", "Naprawa: PLN 200."]) expect(featuresOf({ reading: of(`<p>${text}</p>`), card: null })!.price, text).toBe(true);
  });
  it("is not missing from the page when a file repeats it", () => {
    const blocks = contentOf("<p>Naprawa kosztuje około 200 zł.</p>").blocks;
    expect(notOnPage("Naprawa: 200 zł. Przegląd: 90 zł.", pagePrices(blocks), amountsSaid("Naprawa kosztuje około 200 zł.")).map(({ amount }) => amount)).toEqual(["90"]);
  });
});
