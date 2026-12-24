import { describe, expect, it } from "vitest";
import { linksOf, platformOf, problemOf, structuredData, titleOf } from "./html";
import { pageText } from "./page-text";
import { chooseRoutes, kindOf, sitemapOf, sitemapsIn } from "./routes";
import { evened, numbersIn, sentencesOf, stands } from "./text";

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
  it("come from a sitemap or an index of them", () => {
    expect(sitemapOf('<urlset><url><loc> https://a.example/x?a=1&amp;b=2 </loc></url><url><loc><![CDATA[https://a.example/y]]></loc></url></urlset>')).toEqual({ index: false, addresses: ["https://a.example/x?a=1&b=2", "https://a.example/y"] });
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
    expect(text.split("\n")).toEqual(["Naprawa", "Diagnoza kosztuje 120 zł.", "Usługa Cena", "Logo 1200 zł", "Na rynku od 2011 roku", "+48 123 456 789"]);
    expect([words, problem]).toEqual([19, null]);
  });
  it("of a page that refused the reader, is missing or broken is no text of the website", () => {
    expect(pageText(answer({ status_code: 403, page_as_markdown: "Just a moment... Ray ID 8123" })).problem).toBe("reader_refused");
    expect(pageText(answer({ status_code: 200, page_as_markdown: "Just a moment... Ray ID 8123" })).problem).toBe("reader_refused");
    expect(pageText(answer({ status_code: 404, page_as_markdown: "404" })).problem).toBe("page_not_found");
    expect(pageText({ state: "empty" } as PageAnswer).problem).toBe("page_broken");
    expect([problemOf(500, "", 0), problemOf(503, "Checking your browser", 3), problemOf(200, "captcha ".repeat(100), 100)]).toEqual(["page_broken", "reader_refused", null]);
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
