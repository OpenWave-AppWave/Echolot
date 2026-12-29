import { expect, it } from "vitest";
import { dataOf, fileOf, markdownOf, pageHtmlOf, scriptOf, slugOf } from "./files";

const one = { title: 'Ile kosztuje "naprawa" łóżka?', description: "Od 200 zł.", body: "Od **200 zł**.\n\n## Kiedy\n\n- dziś", author: "Ewa Przykładowa", approvedAt: new Date("2026-12-29T10:00:00Z"), brand: "Pralki Przykład", language: "pl", zone: "Europe/Warsaw", home: "https://pralki.example/" };

it("[B.6] hands over the same words as Markdown, HTML, a file and data", () => {
  expect(markdownOf(one)).toBe('# Ile kosztuje "naprawa" łóżka?\n\nOd **200 zł**.\n\n## Kiedy\n\n- dziś\n');
  expect(pageHtmlOf(one)).toContain("<h1>Ile kosztuje &quot;naprawa&quot; łóżka?</h1>\n<p>Od <strong>200 zł</strong>.</p>\n<h2>Kiedy</h2>");
  expect(fileOf(one)).toMatch(/^---\ntitle: "Ile kosztuje \\"naprawa\\" łóżka\?"\ndescription: "Od 200 zł\."\nauthor: "Ewa Przykładowa"\ndate: "2026-12-29"\nlang: "pl"\n---\n\n# Ile/);
  expect(dataOf(one)).toMatchObject({ "@type": "BlogPosting", headline: one.title, description: one.description, author: { name: one.author } });
  expect(slugOf(one.title)).toBe("ile-kosztuje-naprawa-lozka");
});

it("[B.6] lets no text end the script", () => {
  expect(scriptOf({ ...one, title: "</script><script>alert(1)" }).match(/<\/script>/g)).toHaveLength(1);
});

it("[B.6] the day is the one of the website, not of Greenwich", () => {
  const late = { ...one, approvedAt: new Date("2026-12-29T23:30:00Z") };
  expect(dataOf(late).dateModified).toBe("2026-12-30");
  expect(fileOf(late)).toContain('date: "2026-12-30"');
});

it("[B.4] [B.6] no link leaves that the check did not name", () => {
  const title = "Zobacz [tu](https://zly.example)";
  expect(pageHtmlOf({ ...one, title })).toContain(`<h1>${title}</h1>`);
  expect(markdownOf({ ...one, title })).toContain("# Zobacz \\[tu\\](https\\://zly.example)");
});
