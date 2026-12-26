import { createTranslator, NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { AnswerNow } from "../analysis/judged";
import type { Claim } from "../analysis/page";
import type { Shown } from "./analysis";
import { claimAt, Claims, SAID, saidPath } from "./claims";
import { openWrong } from "./now";

const now = vi.hoisted(() => ({ data: null as unknown }));
vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("../analysis/page", () => ({ analysisOf: async () => now.data }));
vi.mock("./corrections", () => ({ Decide: () => null }));

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const claim = (i: number, more: Partial<Claim> = {}): Claim => ({ id: `${i}`, type: "price", quote: `cost ${i}`, value: `value-${i}.`, priceOf: "firm", verdict: i % 2 ? "stale" : "invented", unchecked: null, known: null, decided: null, in: [{ answerId: `${i}`, key: "k" }], platforms: ["chatgpt"], ...more });
/** The answers that hold these claims, one statement each. */
const answersOf = (claims: Claim[]) => claims.map(({ in: [{ answerId, key }] }) => ({ id: answerId, platform: "chatgpt", isUs: null, outcome: { standing: "ours", matches: [] }, statements: [{ key }] })) as unknown as AnswerNow[];
/** What the list shows at an address. */
function shown(claims: Claim[], search: Shown["search"], { figures = [], answers = answersOf(claims), phase = null }: { figures?: unknown[]; answers?: AnswerNow[]; phase?: Shown["phase"] } = {}) {
  const props = { data: { claims, figures, report: { answers } }, id: "one", search, phase, language: "pl", timeZone: "Europe/Warsaw", t: createTranslator(about) } as unknown as Shown;
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(Claims, props)));
  return { values: [...html.matchAll(/>(value-\d+)\.</g)].map(([, value]) => value), pages: [...(html.match(/<nav aria-label="Pages of the list".*?<\/nav>/)?.[0] ?? "").matchAll(/href="([^"]+)"/g)].map(([, href]) => href.replaceAll("&amp;", "&")), counts: [...html.matchAll(/tabular-nums">(\d+)<\/span>/g)].map(([, count]) => Number(count)), html };
}

it("every wrong statement that the menu counts is on the first tab, and a page past the end shows the last", async () => {
  const claims = [...Array.from({ length: 47 }, (_, i) => claim(i)), claim(47, { verdict: "correct" }), claim(48, { decided: { by: "Ola", at: new Date() } }), claim(49, { verdict: null, unchecked: "no_listing" })];
  now.data = { claims, report: { chosen: { read: 3, failed: 1 } } };
  const [first, second] = [shown(claims, {}), shown(claims, { claims: "2", show: "3" })];
  expect([first.values.length, second.values.length]).toEqual([25, 22]);
  expect(new Set([...first.values, ...second.values]).size).toBe(await openWrong("one"));
  expect(first.counts).toEqual([47, 1, 1, 50]);
  expect(first.pages).toEqual(["/sites/one/ai/said?claims=2"]);
  // The names below keep how many of them were asked for.
  expect(second.pages).toEqual(["/sites/one/ai/said?show=3"]);
  expect(shown(claims, { claims: "9" }).values).toEqual(second.values);
  for (const wrong of ["0", "-1", "x", ["1", "2"]]) expect(shown(claims, { claims: wrong, verdict: "x", claim: "x" }).values).toEqual(first.values);
  expect(shown(claims, { verdict: "correct" }).values).toEqual(["value-47"]);
  expect(shown(claims, { verdict: "open" }).values).toEqual(["value-49"]);
  // Not compared is not "none".
  expect(shown(claims, { verdict: "open" }).html).not.toContain(en.analysis.claim.oursNone);
  expect(shown(claims, { verdict: "all", claims: "2" }).pages).toEqual(["/sites/one/ai/said?verdict=all"]);
  expect(saidPath("one", { claims: 2, show: 4 })).toBe("/sites/one/ai/said?claims=2&show=4");
});

it("with nothing to decide all statements are shown, and an empty tab says so", () => {
  const claims = [claim(1, { verdict: "correct" })];
  expect(shown(claims, {}).values).toEqual(["value-1"]);
  expect(shown(claims, { verdict: "decide" }).html).toContain(en.analysis.claim.empty);
  expect(shown([], {}).html).toContain(en.analysis.noClaims);
});

it("the page opens with how much of what the answers say agrees, and what the models remember never passes for a search", () => {
  const known = { state: "known", fraction: { hits: 2, of: 5 }, noise: null, decided: 0, unclear: 0 };
  const said = (searched: unknown, memory: unknown, claims = [claim(1)], phase: Shown["phase"] = null) => shown(claims, { verdict: "all" }, { figures: [{ name: "facts_correct", searched, memory }], phase }).html;
  expect(said(known, known)).toContain("agree with your facts: 2 of 5 compared.");
  // What it is counted from opens over this page, with its tab.
  expect(said(known, known)).toContain('href="/sites/one/ai/said?verdict=all&amp;figure=facts_correct"');
  expect(said({ ...known, fraction: { hits: 0, of: 5 } }, known)).toContain("No detail in the answers agrees with your facts (compared: 5).");
  expect(said(known, known)).not.toContain(en.analysis.memory);
  expect(said({ state: "none" }, known)).toContain(en.analysis.memory);
  expect(said({ state: "none" }, { state: "none" }, [claim(1, { verdict: null })])).toContain(en.analysis.claim.unknown);
  // Compared, but in answers that may speak of another firm.
  expect(said({ state: "none" }, { state: "none" })).toContain(en.analysis.claim.unclear);
  const running = said(known, known, [], "running");
  expect(running).toContain(en.score.conclusion.running);
  expect(running).not.toContain(en.analysis.noClaims);
  expect(running).not.toContain("2 of 5");
});

it("the address of a claim stands when it is judged, and one of another reading opens nothing", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const answers = [{ id, statements: [{ key: "a" }, { key: "b" }] }] as unknown as AnswerNow[];
  const claims = [claim(1, { in: [{ answerId: id, key: "b" }], decided: { by: "Ola", at: new Date() } })];
  expect(SAID.parse({ claim: `${id}.1` }).claim).toBe(`${id}.1`);
  expect(claimAt(`${id}.1`, claims, answers)).toBe(claims[0]);
  for (const other of [`${id}.0`, `${id}.7`, "00000000-0000-4000-8000-000000000002.1"]) expect(claimAt(other, claims, answers)).toBeUndefined();
});

it("without a reading nobody knows how many statements are wrong", async () => {
  for (const chosen of [null, { read: 2, failed: 2 }]) {
    now.data = { claims: [], report: { chosen } };
    expect(await openWrong("two")).toBeNull();
  }
  now.data = null;
  expect(await openWrong("three")).toBeNull();
});
