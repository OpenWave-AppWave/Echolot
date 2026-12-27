import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import pl from "../../../../messages/pl.json";
import { FactBar } from "./fact-bar";

const bar = (counts: Parameters<typeof FactBar>[0]) => renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "pl", messages: pl, timeZone: "Europe/Warsaw" } as unknown as Parameters<typeof NextIntlClientProvider>[0], createElement(FactBar, counts)));

it("draws each part to its count, leaves an empty one out and says every count in words", () => {
  const html = bar({ right: 34, wrong: 5, part: 0, other: 1, open: 6 });
  expect([...html.matchAll(/(bg-[\w/-]+)" style="flex-grow:(\d+)/g)].map(([, fill, count]) => [fill, count])).toEqual([["bg-success", "34"], ["bg-destructive", "5"], ["bg-chart-5", "1"], ["bg-foreground/5", "6"]]);
  expect(html).toContain("Zgodne: 34. Błędne: 5. Niepełne: 0. O innej firmie: 1. Bez porównania: 6.");
});

it("draws nothing without a statement", () => expect(bar({ right: 0, wrong: 0, part: 0, other: 0, open: 0 })).toBe(""));
