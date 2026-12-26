import { expect, it } from "vitest";
import type { RegisterRow } from "./prompt";
import { rowsFor } from "./rows";

const row = (id: string, type: string, subject: string | null, value: string): RegisterRow => ({ id, type, subject, value, holds: true });
/** 200 services that share the word of the main one, and a hundred other rows. */
const FILLER = [
  ...Array.from({ length: 200 }, (_, i) => row(`price-${i}`, "price", `Naprawa ekspresu, model X${i}`, `${1000 + i} zł`)),
  ...Array.from({ length: 100 }, (_, i) => row(`service-${i}`, "service", null, `Usługa warsztatowa ${i}`)),
];
const RARE = [row("person", "person", "właściciel", "Jan Kowalski"), row("rent", "price", "Wynajem młynka", "90 zł"), row("warranty", "number", "Gwarancja", "12 miesięcy"), row("street", "address", null, "ul. Polna 5, Kraków"), row("since", "timeline", null, "od 2011 roku"), row("not", "not_done", null, "nie skupujemy części")];
const REGISTER = [...FILLER, ...RARE];
const idsOf = (text: string) => rowsFor(text, REGISTER).map(({ id }) => id);

it("[U.7] of a long register at most 60 rows go with an answer, in the order of the register, and a short one goes whole", () => {
  const ids = idsOf("Naprawa ekspresu w Krakowie u Janem Kowalskim, gwarancja 12 miesięcy, wynajem młynka 90 zł.");
  expect(ids).toHaveLength(60);
  expect(ids).toEqual(REGISTER.map(({ id }) => id).filter((id) => ids.includes(id)));
  expect(rowsFor("Cokolwiek", REGISTER.slice(-60))).toHaveLength(60);
});

it("[U.7] rows are chosen by names in any case, cities, amounts with their units and words of the service", () => {
  expect(idsOf("Naprawą ekspresu zajmuje się firma Kowalskiego.")).toContain("person");
  expect(idsOf("Naprawa ekspresu w Krakowie.")).toContain("street");
  expect(idsOf("Naprawa ekspresu, na wszystko 12 miesiącami gwarancji.")).toContain("warranty");
  expect(idsOf("Naprawa ekspresu kosztuje 1137 zł.")).toContain("price-137");
  expect(idsOf("Wynajmem młynka albo naprawa ekspresu.")).toContain("rent");
});

it("[U.7] a type that nothing in the answer points to still has one row, so that what the answer leaves out can be told", () => {
  const types = new Set(rowsFor("Nic o tym nie wiem.", REGISTER).map(({ type }) => type));
  expect([...types].sort()).toEqual(["address", "not_done", "number", "person", "price", "service", "timeline"]);
  expect(idsOf("Nic o tym nie wiem.")).toHaveLength(7);
});

it("a long answer and a long register take a moment", () => {
  const started = performance.now();
  idsOf("Naprawa ekspresu w Krakowie, 12 miesięcy gwarancji. ".repeat(1000));
  expect(performance.now() - started).toBeLessThan(3000);
});

it("a long price list whose words all begin like the answer's takes a moment", () => {
  const letters = "abcdefghijklmnopqrstuwyz";
  const stems = ["napra", "ekspr", "krako", "miesi", "gwara"];
  const word = (n: number) => `${stems[n % stems.length]}${letters[Math.floor(n / letters.length) % letters.length]}${letters[n % letters.length]}`;
  const register = Array.from({ length: 3000 }, (_, i) => row(`p${i}`, "price", `Usługa ${[1, 2, 3, 4, 5, 6, 7, 8].map((part) => word(i * 8 + part)).join(" ")}`, `${i} zł`));
  const started = performance.now();
  for (let i = 0; i < 5; i++) rowsFor("Naprawa ekspresu w Krakowie, 12 miesięcy gwarancji. ".repeat(50), register);
  rowsFor(`${"1".repeat(60_000)} zł ${"a".repeat(60_000)}`, register);
  expect(performance.now() - started).toBeLessThan(3000);
});
