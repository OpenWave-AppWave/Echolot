import { createTranslator, NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { Claim } from "../analysis/page";
import type { Shown } from "./analysis";
import { Claims, saidPath } from "./claims";
import { openWrong } from "./now";

const now = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("../analysis/page", () => ({ analysisOf: async () => now.data }));
vi.mock("./corrections", () => ({ Decide: () => null }));

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const claim = (i: number, more: Partial<Claim> = {}): Claim => ({ id: `${i}`, type: "price", quote: `cost ${i}`, value: `value-${i}.`, priceOf: "firm", verdict: i % 2 ? "stale" : "invented", unchecked: null, known: null, decided: null, in: [{ answerId: `${i}`, key: "k" }], platforms: ["chatgpt"], ...more });
/** What the list shows at an address. */
function shown(claims: Claim[], search: Shown["search"]) {
  const props = { data: { claims }, id: "one", search, language: "pl", timeZone: "Europe/Warsaw", t: createTranslator(about) } as unknown as Shown;
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(Claims, props)));
  return { values: [...html.matchAll(/>(value-\d+)\.</g)].map(([, value]) => value), links: [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href.replace("&amp;", "&")), html };
}

it("every wrong statement that the menu counts is on one of the pages, and one past the end shows the last", async () => {
  const claims = [...Array.from({ length: 47 }, (_, i) => claim(i)), claim(47, { verdict: "correct" }), claim(48, { decided: { by: "Ola", at: new Date() } })];
  now.data = { claims, report: { chosen: { read: 3, failed: 1 } } };
  const [first, second] = [shown(claims, {}), shown(claims, { claims: "2", show: "3" })];
  expect([first.values.length, second.values.length]).toEqual([25, 24]);
  expect(new Set([...first.values, ...second.values]).size).toBe(49);
  expect(await openWrong("one")).toBe(47);
  expect(first.links).toEqual(["/sites/one/ai/said?claims=2"]);
  // The names below keep how many of them were asked for.
  expect(second.links).toEqual(["/sites/one/ai/said?show=3"]);
  expect(shown(claims, { claims: "9" }).values).toEqual(second.values);
  for (const wrong of ["0", "-1", "x", ["1", "2"]]) expect(shown(claims, { claims: wrong }).values).toEqual(first.values);
  expect(shown(claims.slice(0, 25), {}).links).toEqual([]);
  expect(saidPath("one", { claims: 2, show: 4 })).toBe("/sites/one/ai/said?claims=2&show=4");
});

it("without a reading nobody knows how many statements are wrong", async () => {
  for (const chosen of [null, { read: 2, failed: 2 }]) {
    now.data = { claims: [], report: { chosen } };
    expect(await openWrong("two")).toBeNull();
  }
  now.data = null;
  expect(await openWrong("three")).toBeNull();
});
