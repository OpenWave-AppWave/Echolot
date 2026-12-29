import { expect, it } from "vitest";
import { blocksOf, htmlOf, linksOf, plainOf } from "./markdown";

const TEXT = `Naprawa kosztuje **200 zł**. Zobacz [cennik](/cennik).
Druga linia.

## Od czego zależy

- marka
- *wiek*

1. Telefon
2. Wycena`;

it("reads headings, paragraphs, lists, bold, italics and links", () => {
  expect(blocksOf(TEXT).map(({ type }) => type)).toEqual(["p", "h2", "ul", "ol"]);
  expect(plainOf(TEXT)).toBe("Naprawa kosztuje 200 zł. Zobacz cennik. Druga linia.\nOd czego zależy\nmarka\nwiek\nTelefon\nWycena");
  expect(linksOf(TEXT)).toEqual(["/cennik"]);
  expect(htmlOf(TEXT)).toContain('<p>Naprawa kosztuje <strong>200 zł</strong>. Zobacz <a href="/cennik">cennik</a>. Druga linia.</p>\n<h2>Od czego zależy</h2>\n<ul>\n  <li>marka</li>');
});

it("lets no tag, no script and no other scheme through", () => {
  const html = htmlOf('<script>alert(1)</script> [x](javascript:alert(1)) [y](//zly.example) [z](https://a.example/"onclick="x) **<b>**');
  expect(html).not.toMatch(/<script|<b>|href="javascript|href="\/\/|"onclick="x"/);
  expect(html).toContain("&lt;script&gt;");
});

it("takes a hostile text in no time", () => {
  const from = performance.now();
  for (const one of ["[", "*", "**a", "[a](", "[a](b", "- ", "# "]) blocksOf(one.repeat(30_000));
  expect(performance.now() - from).toBeLessThan(3000);
});
