import { NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NOT_COMPARED } from "@/lib/comparison";
import en from "../../../messages/en.json";
import pl from "../../../messages/pl.json";
import { Change, NumberLink, ShareBar, ShareRow, toneOf } from "./calm";

const shown = (part: ReactNode) => renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "pl", messages: pl, timeZone: "Europe/Warsaw" } as unknown as Parameters<typeof NextIntlClientProvider>[0], part));

it.each([
  ["half", 3, 6, true, "success"],
  ["under half", 2, 6, true, "danger"],
  ["no data", 0, 0, true, "neutral"],
  ["none of many questions and assistants", 0, 6, true, "danger"],
  ["none of one question or one assistant", 0, 6, false, "neutral"],
  ["some of one question", 1, 6, false, "danger"],
] as const)("the tone of a share: %s", (_, hits, of, isBroad, tone) => expect(toneOf(hits, of, isBroad)).toBe(tone));

describe("the bar of a share", () => {
  const bar = (value: number, of: number) => shown(createElement(ShareBar, { value, of, tone: "success" }));
  it("draws nothing without data, and an empty track for none", () => {
    expect(bar(0, 0)).toBe("");
    expect(bar(0, 4)).toContain("width:0");
  });
  it("fills by the share and never more than whole", () => {
    expect(bar(1, 4)).toContain("25%");
    expect(bar(9, 4)).toContain("100%");
    expect(bar(1, 4)).toContain("bg-success");
  });
});

it("a row of a share says no data without any, and never a zero", () => {
  const row = (value: number, of: number) => shown(createElement(ShareRow, { label: "ChatGPT", value, of }));
  expect(row(0, 0)).toContain(pl.audit.noData);
  expect(row(0, 0)).not.toContain("0 z 0");
  expect(row(12, 16)).toMatch(/ChatGPT.*12 z 16.*75%/);
});

it("a large number is a link whose name holds the name, the value and what it opens, and focus can come back to it", () => {
  const html = shown(createElement(NumberLink, { metric: "answers_recommended", href: "/there", label: "Polecenia", value: "21 z 47" }));
  expect(html).toContain('aria-label="Polecenia, 21 z 47, skąd ta liczba"');
  expect(html).toContain('id="read-figure-answers_recommended"');
  expect(html).toContain('href="/there"');
  expect(html).toContain(">21 z 47<");
});

describe("[E.8] the word of a change", () => {
  const word = (side: Parameters<typeof Change>[0]["side"], said?: string) => shown(createElement(Change, { side, said }));
  it("says no change only of what was compared", () => {
    expect(word("same")).toBe(pl.compared.same);
    for (const side of [null, ...NOT_COMPARED]) expect(word(side), `${side}`).toBe(pl.overview.notCompared);
    expect(word(undefined)).toBe("");
  });
  it("shows worse as plainly as better, with both numbers for a screen reader", () => {
    expect(word("better")).toContain("text-success");
    expect(word("worse", "Gorzej: było 3 z 4, jest 1 z 4")).toMatch(/text-destructive.*Gorzej: było 3 z 4, jest 1 z 4/);
  });
});

it("both languages set what a large number is counted from in the small size", () => {
  for (const { large } of [pl.overview, en.overview]) for (const text of Object.values(large)) expect(text).toMatch(/<unit> .+<\/unit>$/);
});
