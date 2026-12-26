import { expect, it } from "vitest";
import { speaksOfOthers } from "./sources";

const other = { host: "obok.example", pages: [] };
const speaks = (title: string | null, url = "https://firma.example/strona", host = "firma.example") => {
  const seen = { host, pages: [{ url, title }] };
  return speaksOfOthers(seen, [seen, other]);
};

it("a title that names a type sets its domain apart, in English and in any form of the Polish word", () => {
  for (const title of ["Every domain here is a Competitor", "price page", "Ranking serwisów", "To strona konkurencji", "Lista konkurentów", "W katalogu firm", "Opinie klientów", "Bez opinii", "Recenzje", "Poradniki", "Na forum", "Nasze portfolio", "CENNIKI", "Wizytówki firm"]) expect(speaks(title), title).toBe(true);
  for (const title of ["Naprawa ekspresów", null]) expect(speaks(title), String(title)).toBe(false);
});

it("ordinary words of an address do not, and neither does the name of the domain itself", () => {
  for (const path of ["cennik", "ranking", "forum", "opinie", "portfolio", "katalog/poradnik", "competitor"]) expect(speaks("Strona", `https://firma.example/${path}`), path).toBe(false);
  expect(speaks("ranking.example: strona", "https://ranking.example/ranking", "ranking.example")).toBe(false);
});

it("another of the domains does, in a title and in an address", () => {
  expect(speaks("Uwaga: OBOK.example sprzedaje")).toBe(true);
  expect(speaks("Strona", "https://firma.example/?o=obok.example")).toBe(true);
});
