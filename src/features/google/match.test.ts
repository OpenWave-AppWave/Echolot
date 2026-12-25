import { expect, it } from "vitest";
import { gscRank, measures } from "./match";

const site = { host: "kowalski.example", basePath: "" };

it("[F1.2] a domain property comes before a prefix, https before http, and another site's never", () => {
  const all = ["http://kowalski.example/", "https://www.kowalski.example/", "sc-domain:kowalski.example", "sc-domain:inny.example", "https://inny.example/", "https://blog.kowalski.example/", "https://www.kowalski.example/blog/", "sc-domain:kowalski.example.evil.example", "not an address"];
  const fits = all.filter((one) => gscRank(one, site) !== null).sort((a, b) => gscRank(a, site)! - gscRank(b, site)!);
  expect(fits).toEqual(["sc-domain:kowalski.example", "https://www.kowalski.example/", "http://kowalski.example/"]);
});

it("a wider property covers a site under a path, a narrower one does not", () => {
  const under = { host: "kowalski.example", basePath: "/pl" };
  for (const property of ["sc-domain:kowalski.example", "https://kowalski.example/", "https://kowalski.example/pl/"]) expect(gscRank(property, under)).not.toBeNull();
  for (const property of ["https://kowalski.example/en/", "https://kowalski.example/pl/blog/"]) expect(gscRank(property, under)).toBeNull();
  expect(gscRank("sc-domain:kowalski.example", { host: "blog.kowalski.example", basePath: "" })).not.toBeNull();
});

it("a GA4 property is the site's when a data stream measures its host", () => {
  expect(measures(["https://inny.example", "https://www.kowalski.example"], site)).toBe(true);
  expect(measures(["https://blog.kowalski.example", "kowalski"], site)).toBe(false);
  expect(measures([], site)).toBe(false);
});
