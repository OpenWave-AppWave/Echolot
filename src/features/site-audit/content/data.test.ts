import { describe, expect, it } from "vitest";
import { dataOf, isUnseen } from "./data";

const data = (...blocks: unknown[]) => dataOf(blocks.map((one) => (typeof one === "string" ? one : JSON.stringify(one))));

describe("dataOf", () => {
  it("[W6.3] finds the firm by its lasting id, wherever it stands", () => {
    expect(data({ "@graph": [{ "@type": "Person", "@id": "#anna", name: "Anna" }, { "@type": "WebSite", inLanguage: "pl" }, { "@type": ["LocalBusiness", "Store"], "@id": "https://kawa.example/#firma", name: "Kawa", areaServed: "Kraków", priceRange: "150-900 zł" }] })).toMatchObject({ entity: { type: "LocalBusiness", id: "https://kawa.example/#firma" }, website: true, language: true, area: true, priceRange: "150-900 zł" });
    expect(data({ "@type": "Organization", name: "Kawa" }).entity).toEqual({ type: "Organization", id: null });
    expect(data({ "@type": "Article", author: { "@type": "Person", name: "Anna" }, dateModified: "2026-01-02" })).toMatchObject({ entity: { type: "Person" }, article: { author: true, date: true } });
  });
  it("[C6] counts a block that nobody can read", () => expect(data('{"@type": "Service",}', { "@type": "Service" })).toMatchObject({ blocks: 2, broken: 1, types: ["Service"] }));
  it("[F7.3] reads offers with the name of what they sell", () => {
    const found = data(
      { "@type": "Service", name: "Przegląd ekspresu", offers: { "@type": "Offer", price: "150.00", priceCurrency: "PLN" } },
      { "@type": "Service", name: "Naprawa", offers: { "@type": "AggregateOffer", lowPrice: 200, priceCurrency: "pln" } },
      { "@type": "LocalBusiness", name: "Kawa", hasOfferCatalog: { "@type": "OfferCatalog", name: "Cennik", itemListElement: [{ "@type": "Offer", itemOffered: { "@type": "Service", name: "Odkamienianie" }, priceSpecification: { price: 90, priceCurrency: "PLN", valueAddedTaxIncluded: false, unitCode: "HUR" } }] } },
      { "@type": "Product", name: "Młynek", offers: { "@type": "Offer", price: 300 } },
    );
    expect(found.offers).toEqual([
      { name: "Przegląd ekspresu", low: 150, high: 150, currency: "PLN", tax: null, per: null, said: "150 PLN" },
      { name: "Naprawa", low: 200, high: null, currency: "PLN", tax: null, per: null, said: "200 PLN" },
      { name: "Odkamienianie", low: 90, high: 90, currency: "PLN", tax: "net", per: "hour", said: "90 PLN" },
    ]);
    expect(found.unclear).toBe(1);
  });
  it("[X.9] finds places counted twice, and none where the places are left out", () => {
    const list = (...places: (number | undefined)[]) => data({ "@type": "BreadcrumbList", itemListElement: places.map((position) => ({ "@type": "ListItem", position })) });
    expect(list(1, 2, 2)).toMatchObject({ positions: 1, breadcrumbs: true });
    expect(list(1, 2, 3).positions).toBe(0);
    expect(list(undefined, undefined).positions).toBe(0);
  });
  it("ends on data without an end", () => {
    const deep = `${'{"a":'.repeat(3000)}1${"}".repeat(3000)}`;
    expect(dataOf([deep, JSON.stringify(Array.from({ length: 50_000 }, () => ({ "@type": "Offer", price: 1, priceCurrency: "PLN" })))]).offers).toHaveLength(100);
  });
});

it("[W6.3] a rating is unseen when neither its value nor its count stands on the page", () => {
  expect(isUnseen({ value: "4.9", count: "312" }, "Ocena 4,9 w Google")).toBe(false);
  expect(isUnseen({ value: "4.9", count: "312" }, "312 opinii")).toBe(false);
  expect(isUnseen({ value: "5", count: "87" }, "Naprawa od 150 zł, 25 lat pracy")).toBe(true);
});
