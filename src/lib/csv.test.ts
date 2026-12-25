import { expect, it } from "vitest";
import { csvRows } from "./csv";

const cells = (text: string) => csvRows(text)?.map((one) => one.cells);

it("reads commas, semicolons and tabs, with a byte order mark, Windows lines and blank ones", () => {
  for (const separator of [",", ";", "\t"]) expect(cells(`\ufeffDate${separator}Citations\r\n2026-12-01${separator}5\r\n\r\n`)).toEqual([["Date", "Citations"], ["2026-12-01", "5"]]);
  expect(cells("")).toEqual([]);
  // A decimal comma in a file of semicolons is no separator.
  expect(cells("a;b\n1,5;2")).toEqual([["a", "b"], ["1,5", "2"]]);
});
it("keeps separators, line ends and doubled marks that stand in quotation marks, and counts the lines of the file", () => {
  expect(csvRows('"a,x;y;z",b\n"one\ntwo","say ""hi"""\nlast,1')).toEqual([{ line: 1, cells: ["a,x;y;z", "b"] }, { line: 2, cells: ["one\ntwo", 'say "hi"'] }, { line: 4, cells: ["last", "1"] }]);
  expect(cells('5" screen,1')).toEqual([['5" screen', "1"]]);
});
it("gives nothing of a file that ends inside quotation marks", () => expect(csvRows('a,b\n"1,2')).toBeNull());
it("takes a long cell full of quotation marks in no time", () => {
  const started = Date.now();
  csvRows(`${" ".repeat(450_000)}a${'"'.repeat(450_000)}`);
  expect(Date.now() - started).toBeLessThan(2000);
});
