import { expect, it } from "vitest";
import { amountsIn, directivesIn, pageFacts } from "./page-facts";

const PAGE = `<!doctype html><html lang="pl"><head><title>Cennik &amp; terminy</title>
<meta content="Ile kosztuje naprawa" name=description><link rel="canonical" href="/cennik"><link rel="alternate" hreflang="en" href="/en/prices">
<meta name="robots" content="index, max-snippet:0"><meta name="googlebot" content="noindex"><meta property="og:url" content="http://localhost:3000/cennik">
<link rel="stylesheet" href="/a.css"><script src="/a.js"></script><script>var x = "<h1>Nie</h1> 999 zł";</script></head>
<body><!-- <h1>Nie</h1> --><main><h1>Cennik <span>napraw</span></h1><h2>Dojazd</h2><p>Naprawa od 1 200 zł, dojazd 40&nbsp;zł.</p><p data-nosnippet>To <p>nie</p></p>
<div data-nosnippet>Ukryte <div>dwa</div> słowa</div><img src="/a.png" alt="x"></main>
<script type="application/ld+json">{"@graph":[{"@type":"Organization","@id":"#a","name":"A","url":"https://a.example/"},{"@type":["LocalBusiness","Store"],"@id":"#b","name":"A"}]}</script></body></html>`;

it("[W2.1] reads what the HTML says, and nothing out of scripts and comments", () => {
  const facts = pageFacts(PAGE, "https://a.example/cennik?x=1");
  expect(facts).toMatchObject({
    title: "Cennik & terminy", description: "Ile kosztuje naprawa", canonical: "https://a.example/cennik",
    counts: { h1: 1, h2: 1, main: 1, hreflang: 1 }, headings: ["Cennik napraw", "Dojazd"],
    types: ["LocalBusiness", "Organization", "Store"], firms: ["#a", "#b"], hiddenWords: 3, tagManager: false,
    directives: [{ of: "robots", asks: ["index", "max-snippet:0"] }, { of: "googlebot", asks: ["noindex"] }],
    resources: ["https://a.example/a.css", "https://a.example/a.js", "https://a.example/a.png"],
  });
  expect(facts.amounts).toEqual(["1200 pln", "40 pln"]);
  expect(facts.named).toContain("http://localhost:3000/cennik");
  expect(facts.head).toEqual({ title: facts.title, description: facts.description, canonical: facts.canonical });
});

it("[Q.5] tells the day of a change apart from the words of the page", () => {
  const read = (body: string, head = "") => pageFacts(`<html><head>${head}</head><body>${body}</body></html>`, "https://a.example/");
  const data = (day: string) => `<script type="application/ld+json">{"@type":"Article","dateModified":"${day}"}</script>`;
  expect(read("<p>x</p>", data("2026-12-01T10:00:00+01:00")).modified).toBe("2026-12-01");
  expect(read("<p>x</p>", '<meta property="article:modified_time" content="2026-12-02T10:00:00Z">').modified).toBe("2026-12-02");
  expect(read("<p>x</p>").modified).toBeNull();
  const [first, second] = [read("<p>Aktualizacja: 1 grudnia 2026</p><p>Naprawa trwa 5 dni.</p>"), read("<p>Aktualizacja: 24 grudnia 2026</p><p>Naprawa trwa 5 dni.</p>")];
  expect([first.dates, second.dates]).toEqual([["1 grudnia 2026"], ["24 grudnia 2026"]]);
  expect(first.textHash).toBe(second.textHash);
  expect(["Last updated on December 24, 2026", "Opublikowano 24.12.2026", "Data publikacji: 2026-12-24"].map((text) => read(`<p>${text}</p>`).dates)).toEqual([["December 24, 2026"], ["24.12.2026"], ["2026-12-24"]]);
  // The date of an event is a part of what the page says.
  const [march, april] = [read("<p>Kurs zaczyna się 1 marca 2027.</p>"), read("<p>Kurs zaczyna się 1 kwietnia 2027.</p>")];
  expect(march.dates).toEqual([]);
  expect(march.textHash).not.toBe(april.textHash);
});

it("[P.3] tells what stands outside the head", () => {
  const facts = pageFacts('<html><head><link rel="canonical" href="https://a.example/"></head><body><p>x</p><title>Późny</title><meta name="description" content="Opis"></body></html>', "https://a.example/");
  expect(facts).toMatchObject({ title: "Późny", description: "Opis", head: { title: null, description: null, canonical: "https://a.example/" }, words: 1 });
});

it("[W2.5] a header may ask everybody or one bot", () => {
  expect(directivesIn("noindex, nofollow")).toEqual([{ of: "robots", asks: ["noindex", "nofollow"] }]);
  expect(directivesIn("googlebot: noindex, nofollow")).toEqual([{ of: "googlebot", asks: ["noindex", "nofollow"] }]);
  expect(directivesIn(["max-snippet: 0", "BingBot: none"])).toEqual([{ of: "robots", asks: ["max-snippet:0"] }, { of: "bingbot", asks: ["none"] }]);
  expect(directivesIn(undefined)).toEqual([]);
});

it("amounts have one form", () => {
  expect(amountsIn("od 1 200,00 zł do 1200 PLN, € 30, 30 EUR i 5 złych")).toEqual(["1200 pln", "30 eur"]);
  for (const text of ["2 000-15 000 zł", "2–15 tys. zł", "od 2 do 15 tys. złotych"]) expect(amountsIn(text), text).toEqual(["15000 pln"]);
});

it("[X.4] a hostile page takes no time", () => {
  const started = performance.now();
  for (const one of ["<", "<a ", '<a "', "<a b='", "<!--", "<script>", "<title>", "<h1>", "1 ", "$", "&", "<meta name=robots content='", "<div data-nosnippet>"]) pageFacts(one.repeat(Math.ceil(1_000_000 / one.length)), "https://a.example/");
  directivesIn("a:".repeat(20_000));
  expect(performance.now() - started).toBeLessThan(6000);
});

it("what is kept of a page stays small whatever the page says", () => {
  const url = `https://a.example/${"p".repeat(1900)}`;
  const long = "x".repeat(5000);
  const hostile = [
    "<img src=a>".repeat(200_000),
    Array.from({ length: 1500 }, (_, i) => `<img src="/${i}-${long.slice(0, 100)}"><meta name="robots" content="${long}${i}">`).join("").slice(0, 10_000_000),
    `<script type="application/ld+json">${JSON.stringify([{ "@type": Array.from({ length: 300_000 }, (_, i) => `T${i}`) }, ...Array.from({ length: 2000 }, (_, i) => ({ "@type": "Organization", name: "A", "@id": `${i}${long.slice(0, 500)}`, url: `/${i}` }))])}</script>`,
  ];
  for (const one of hostile) expect(JSON.stringify(pageFacts(one, url)).length).toBeLessThan(400_000);
}, 20_000);

it("[W4e] [F8.9] reads the firm and its profiles out of the structured data", () => {
  const data = [
    { "@type": "Dentist", name: "Studio", telephone: "+48 12 345 67 89", address: { streetAddress: "ul. Długa 5", postalCode: "31-147", addressLocality: "Kraków" }, sameAs: ["https://facebook.com/studio", "not an address"] },
    { "@type": "Organization", name: "Studio", sameAs: "https://www.linkedin.com/company/studio" },
    { "@type": "Person", name: "Jan", telephone: "1", sameAs: "https://x.com/jan" },
    { "@type": "Product", name: "Szczoteczka" },
  ];
  const read = pageFacts(`<meta property="og:title" content="Studio w sieci"><script type="application/ld+json">${JSON.stringify(data)}</script>`, "https://a.example/");
  expect(read.entities).toEqual([{ name: "Studio", phone: "+48 12 345 67 89", address: "ul. Długa 5, 31-147 Kraków" }, { name: "Studio", phone: null, address: null }]);
  expect(read.profiles).toEqual(["https://facebook.com/studio", "https://www.linkedin.com/company/studio", "https://x.com/jan"]);
  expect(read.socialTitle).toBe("Studio w sieci");
});
