import { expect, it } from "vitest";
import { gscFit, measures } from "./match";

const site = { host: "kowalski.example", basePath: "", displayUrl: "https://www.kowalski.example/" };
const offered = (all: string[], at = site) => all.flatMap((property) => (gscFit(property, at) ? [{ property, ...gscFit(property, at)! }] : [])).sort((a, b) => a.rank - b.rank);

it("[F1.2] a domain property comes first, then the exact protocol and host; another site's never", () => {
  const all = ["http://kowalski.example/", "https://kowalski.example/", "http://www.kowalski.example/", "https://www.kowalski.example/", "sc-domain:kowalski.example", "sc-domain:inny.example", "https://inny.example/", "https://blog.kowalski.example/", "https://www.kowalski.example/blog/", "sc-domain:kowalski.example.evil.example", "not an address"];
  expect(offered(all).map(({ property, matches }) => [property, matches])).toEqual([
    ["sc-domain:kowalski.example", true],
    ["https://www.kowalski.example/", true],
    ["https://kowalski.example/", false],
    ["http://kowalski.example/", false],
    ["http://www.kowalski.example/", false],
  ].toSorted((a, b) => offered(all).findIndex((one) => one.property === a[0]) - offered(all).findIndex((one) => one.property === b[0])));
  expect(offered(all).slice(0, 2).map(({ property }) => property)).toEqual(["sc-domain:kowalski.example", "https://www.kowalski.example/"]);
  expect(offered(all)[2].property).toBe("https://kowalski.example/");
});

it("a wider property covers a site under a path, a narrower one does not", () => {
  const under = { host: "kowalski.example", basePath: "/pl", displayUrl: "https://kowalski.example/pl" };
  for (const property of ["sc-domain:kowalski.example", "https://kowalski.example/", "https://kowalski.example/pl/"]) expect(gscFit(property, under)).toMatchObject({ matches: true });
  for (const property of ["https://kowalski.example/en/", "https://kowalski.example/pl/blog/"]) expect(gscFit(property, under)).toBeNull();
  expect(gscFit("sc-domain:kowalski.example", { host: "blog.kowalski.example", basePath: "", displayUrl: "https://blog.kowalski.example/" })).not.toBeNull();
});

it("a GA4 property is the site's when a data stream measures its host", () => {
  expect(measures(["https://inny.example", "https://www.kowalski.example"], site)).toBe(true);
  expect(measures(["https://blog.kowalski.example", "kowalski"], site)).toBe(false);
  expect(measures([], site)).toBe(false);
});
