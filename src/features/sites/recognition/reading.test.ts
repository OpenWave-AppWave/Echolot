import { describe, expect, it } from "vitest";
import { inStructuredData, numbersLeft } from "./claims";
import { linksOf, problemOf, structuredData, titleOf } from "@/lib/html";
import { pageText } from "@/platform/providers/dataforseo";
import { contradictions, dataDiffers, ownerQuestions } from "./register";
import { platformOf } from "./profile";
import { chooseRoutes, kindOf } from "@/lib/routes";
import { sitemapOf, sitemapsIn } from "@/lib/sitemap";
import { evened, numbersIn, sentencesOf, stands } from "@/lib/text";

type PageAnswer = Parameters<typeof pageText>[0];
const answer = (item: object) => ({ state: "done", result: [{ items: [item] }] }) as unknown as PageAnswer;

describe("[W0.2] the pages that are studied", () => {
  const links = (paths: Record<string, string>) => linksOf(Object.entries(paths).map(([path, text]) => `<a class="m" href="${path}">${text}</a>`).join(""), "https://www.firm.example/");
  const choose = (paths: Record<string, string>, sitemap: string[] = [], basePath = "") => chooseRoutes({ home: `https://www.firm.example${basePath}/`, basePath, links: links(paths), sitemap });

  it("are the home page, up to 4 of the offer, about, pricing and one post, in the order of the menu", () => {
    const chosen = choose(
      { "/": "Start", "/oferta/a": "A", "/oferta/b": "B", "/uslugi/c": "C", "/uslugi/d": "D", "/oferta/e": "E", "/o-nas": "O nas", "/cennik/": "Cennik", "/blog": "Blog", "/kontakt": "Kontakt", "/polityka-prywatnosci": "RODO", "/plik.pdf": "PDF", "https://other.example/oferta": "x", "/oferta/a?ref=1": "A" },
      ["https://firm.example/blog/jak-wybrac", "https://firm.example/oferta/a"],
    );
    expect(chosen.map(({ address, kind }) => [address, kind])).toEqual([["/", "home"], ["/oferta/a", "offer"], ["/oferta/b", "offer"], ["/uslugi/c", "offer"], ["/uslugi/d", "offer"], ["/o-nas", "about"], ["/cennik/", "pricing"], ["/blog/jak-wybrac", "post"]]);
  });
  it("are at least 3 where the website has them, and only the home page where it has nothing else", () => {
    expect(choose({ "/naprawa": "Naprawa", "/montaz": "Montaż", "/serwis": "Serwis" }).map(({ address }) => address)).toEqual(["/", "/naprawa", "/montaz"]);
    expect(choose({})).toEqual([{ address: "/", kind: "home" }]);
  });
  it("stay inside the part of the website that is added", () => {
    expect(choose({ "/en/services": "Services", "/pl/oferta": "Oferta", "/english": "x" }, [], "/en").map(({ address }) => address)).toEqual(["/en/", "/en/services"]);
  });
  it("are recognised by address or by the text of the link, with Polish letters too", () => {
    expect([kindOf("/us%C5%82ugi"), kindOf("/x", "Usługi"), kindOf("/kim-jestesmy"), kindOf("/realizacje/abc"), kindOf("/coffee")]).toEqual(["offer", "offer", "about", "post", "other"]);
  });
  it("are not left out for a word inside a name, and the first part of an address names the section", () => {
    expect(choose({ "/oferta/strona-internetowa": "x", "/services/landing-page": "x", "/page/2": "x", "/tag/logo": "x" }).map(({ address }) => address)).toEqual(["/", "/oferta/strona-internetowa", "/services/landing-page"]);
    expect([kindOf("/oferta/cennik-stron"), kindOf("/blog/cennik-2022")]).toEqual(["offer", "post"]);
  });
  it("stay on the website, and an address too long to be stored is left out", () => {
    expect(chooseRoutes({ home: "https://firm.example/", basePath: "", links: [], sitemap: ["https://firm.example//other.example/oferta", `https://firm.example/oferta/${"ą".repeat(400)}`] })).toEqual([{ address: "/", kind: "home" }]);
  });
  it("come from a sitemap or an index of them", () => {
    expect(sitemapOf('<urlset><url><loc> https://a.example/x?a=1&amp;b=2 </loc></url><url><loc><![CDATA[https://a.example/y]]></loc></url></urlset>')).toEqual({ index: false, hreflang: false, addresses: ["https://a.example/x?a=1&b=2", "https://a.example/y"] });
    expect(sitemapOf(`<loc>https://a.example/${"a".repeat(2029)}🪵</loc>`).addresses[0].isWellFormed()).toBe(true);
    // A picture on a page is no page, and other languages are named beside the address.
    expect(sitemapOf('<urlset><url><loc>https://a.example/x</loc><image:image><image:loc>https://a.example/x.jpg</image:loc></image:image><xhtml:link rel="alternate" hreflang="en" href="https://a.example/en/x"/></url></urlset>')).toEqual({ index: false, hreflang: true, addresses: ["https://a.example/x"] });
    expect(sitemapOf("<sitemapindex><sitemap><loc>https://a.example/1.xml</loc></sitemap></sitemapindex>").index).toBe(true);
    expect(sitemapOf(`<urlset>${"<url><loc>https://a.example/1</loc></url>".repeat(50_010)}</urlset>`).addresses).toHaveLength(50_000);
    expect(sitemapsIn("User-agent: *\nDisallow: /x\nSitemap: https://a.example/map.xml\n sitemap:https://a.example/2.xml")).toEqual(["https://a.example/map.xml", "https://a.example/2.xml"]);
  });
});

it("a hostile page takes no longer to read than an honest one of its size", () => {
  const start = performance.now();
  for (const piece of ["<a ", "<a href=", '<a href="x', "<script application/ld+json>", "<title ", "<html ", "<loc>", "&#x"]) {
    const page = piece.repeat(5_000_000 / piece.length);
    linksOf(page, "https://a.example/");
    structuredData(page);
    titleOf(page);
    sitemapOf(page);
  }
  expect(performance.now() - start).toBeLessThan(10_000);
});

it("reads structured data however deep, and skips a block that is broken", () => {
  const html = '<script type="application/ld+json">{"@graph":[{"@type":"Organization","telephone":"+48 123"}]}</script><script type=application/ld+json>{oops</script>';
  expect(structuredData(html).find((one) => one["@type"] === "Organization")).toMatchObject({ telephone: "+48 123" });
  expect(structuredData("<p>none</p>")).toEqual([]);
});

it("[W1.5] names the platform from the technologies or the page itself, and nothing where nothing was read", () => {
  expect([platformOf('<link href="/wp-content/a.css">', []), platformOf('<script src="/_next/a.js">', []), platformOf(null, ["WordPress"]), platformOf("<p>", ["Shopify"]), platformOf(null, [])]).toEqual(["wordpress", "nextjs", "wordpress", "other", null]);
});

describe("[W1.1] the text of a page", () => {
  it("joins the two forms of the answer, with the footer and the tables, and drops the marks", () => {
    const { text, words, problem } = pageText(answer({ status_code: 200, page_as_markdown: "# Naprawa\n\n**Diagnoza** kosztuje [120 zł](/cennik).\n\n| Usługa | Cena |\n|---|---|\n| Logo | 1200 zł |", page_content: { footer: { primary_content: [{ text: "Na rynku od 2011 roku", url: "https://hidden.example" }] }, main_topic: [{ h_title: "Naprawa" }], contacts: { telephones: ["+48 123 456 789"] } } }));
    expect(text.split("\n")).toEqual(["Naprawa", "Diagnoza kosztuje 120 zł.", "Usługa | Cena", "Logo | 1200 zł", "Na rynku od 2011 roku", "+48 123 456 789"]);
    expect([words, problem]).toEqual([19, null]);
  });
  it("[W1.6] keeps every number: cells apart, a price that is the end of another one, and the footer once", () => {
    const { text } = pageText(answer({ status_code: 200, page_as_markdown: "1200 zł\n\n200 zł\n\n| Logo | 3 | 500 zł |\n\nNa rynku od 2011 roku.", page_content: { main_topic: [{ text: "00 zł" }, { text: "2011" }, { text: "rynku" }] } }));
    expect(text.split("\n")).toEqual(["1200 zł", "200 zł", "Logo | 3 | 500 zł", "Na rynku od 2011 roku.", "00 zł"]);
    expect(numbersIn(text)).not.toContain("3500");
  });
  it("of a page that refused the reader, is missing or broken is no text of the website", () => {
    expect(pageText(answer({ status_code: 403, page_as_markdown: "Just a moment... Ray ID 8123" })).problem).toBe("reader_refused");
    expect(pageText(answer({ status_code: 200, page_as_markdown: "Just a moment... Ray ID 8123" })).problem).toBe("reader_refused");
    expect(pageText(answer({ status_code: 404, page_as_markdown: "404" })).problem).toBe("page_not_found");
    expect(pageText({ state: "empty" } as PageAnswer).problem).toBe("page_broken");
    expect([problemOf(500, "", 0), problemOf(503, "Checking your browser", 3), problemOf(200, "Strona chroniona przez reCAPTCHA", 4)]).toEqual(["page_broken", "reader_refused", null]);
  });
});

it("evens out quotes, dashes and spaces that look alike, and finds whole words only", () => {
  expect(evened("„Od\u00a01\u202f200 zł” – do\u00adraźnie")).toBe('"Od 1 200 zł" - doraźnie');
  expect([stands("Logo", "projekt LOGO."), stands("Lo", "Logo"), stands("zł", "120 zł"), stands("", "x"), stands("a.b", "a.b")]).toEqual([true, false, true, false, true]);
});

it("[W1.6] writes one number one way", () => {
  expect(numbersIn("od 1 200,50 do 2.000 zł, 4,8 z 120 opinii, 2011–2026, 1200.00")).toEqual(["1200.5", "2000", "4.8", "120", "2011", "2026", "1200"]);
  expect(sentencesOf("Diagnoza trwa 24 h. Naprawa do 5 dni.\nLogo 1200 zł")).toEqual(["Diagnoza trwa 24 h.", "Naprawa do 5 dni.", "Logo 1200 zł"]);
});

it("hostile pages and sitemaps cost no more than their length", () => {
  const started = performance.now();
  sitemapOf(`<loc>${" ".repeat(2_000_000)}<`);
  linksOf(`<a href=${"x".repeat(4000)} `.repeat(1000), "https://a.example/");
  pageText(answer({ status_code: 200, page_as_markdown: " ".repeat(500_000), page_content: { main_topic: Array.from({ length: 20_000 }, (_, i) => ({ text: `w ${i}` })) } }));
  const lines = Array.from({ length: 50_000 }, (_, i) => `1 a${i}`);
  const facts = numbersLeft(lines, []);
  expect(facts).toHaveLength(3000);
  expect(numbersLeft(lines, facts)).toEqual([]);
  const repeated = inStructuredData(Array.from({ length: 5000 }, (_, i) => ({ name: `a ${"x".repeat(900)} ${i}` })));
  for (const one of facts) repeated(one);
  // Long runs of one figure, and a list of prices as long as the model may write.
  ownerQuestions(Array.from({ length: 398 }, (_, i) => ({ type: "number" as const, subject: null, value: `${i}`.padStart(500, "7") })), true);
  const ones = inStructuredData([{ a: `x${"1".repeat(199_000)}` }]);
  for (let i = 1; i <= 600; i++) ones({ type: "number", value: "1".repeat(i) });
  const price = (i: number) => ({ id: `${i}`, type: "price" as const, subject: "Usługa", value: `${i} zł`, quote: `Usługa ${"opis ".repeat(50)}${i} zł`, source: "site" as const, address: `/${i % 8}`, confirmedAt: null });
  contradictions(Array.from({ length: 800 }, (_, i) => price(i)));
  dataDiffers([{ name: "ź".repeat(1_000_000), offers: Array.from({ length: 80_000 }, (_, i) => ({ price: i, priceCurrency: "PLN" })) }], [price(1)]);
  expect(performance.now() - started).toBeLessThan(8000);
});

it("signs the database refuses do not get out of structured data", () => {
  expect(structuredData('<script type="application/ld+json">{"telephone":"\\u0000500\\ud800"}</script>')).toEqual([{ telephone: "500\ufffd" }]);
});
