import { expect, it } from "vitest";
import { blocksOf, htmlOf, linksOf, markdownOf, plainOf } from "./markdown";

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

it("writes an address so that no reader decodes a sign in it", () => expect(markdownOf("[a](/x?a=1&lt;b)")).toBe("[a](/x?a=1&amp;lt;b)"));

it("writes the same text as Markdown in which nothing else is a link or a tag", () => {
  expect(markdownOf(TEXT)).toBe("Naprawa kosztuje **200 zł**. Zobacz [cennik](/cennik). Druga linia.\n\n## Od czego zależy\n\n- marka\n- *wiek*\n\n1. Telefon\n2. Wycena");
  for (const one of ["<img src=x onerror=alert(1)>", "[x](javascript:alert(1))", '[x](https://zly.example "t")', "[x](<https://zly.example>)", "[x][1]", "[1]: https://zly.example", "<https://zly.example>", "https://zly.example", "www.zly.example", "---", "+ x", "1986. rok", "`x`", "a\\](b)", "_https://zly.example", "1https://zly.example", "_www.zly.example", "a@zly.example", "[a](/#<https://zly.example>\\)", "[a](/#<b>\\)", "[a](https://a.example/#\u0001<b>)"]) {
    expect(linksOf(one), one).toEqual([]);
    const written = markdownOf(one);
    expect(written, one).not.toMatch(/(?<!\\)[[\]<>`@]|https:\/\/|www\.|^(?:[-+]|\d+\.) ?/);
    // A reader takes the signs away and sees what was typed.
    expect(written.replace(/\\([!-/:-@[-`{-~])/g, "$1"), one).toBe(one);
  }
});
