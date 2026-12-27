import { createTranslator, NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import type { Analysis } from "../analysis/page";
import { Sources } from "./sources";

vi.mock("@/platform/db/client", () => ({ withoutQueryValues: (work: Promise<unknown>) => work }));
vi.mock("../analysis/page", () => ({}));
vi.mock("./corrections", () => ({ Decide: () => null, DomainType: () => null }));

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
type Domain = Analysis["domains"]["all"][number];
const domain = (host: string, answers: number, named: number, more: Partial<Domain> = {}): Domain => ({ host, type: null, typedBy: null, rival: null, answers, named, placed: answers, ...more });
/** Answers to this many questions by as many assistants. */
const asked = (questions: number, platforms = questions) => Array.from({ length: Math.max(questions, platforms) }, (_, i) => ({ one: { questionId: `${i % questions}`, platform: `${i % platforms}` }, hosts: [] }));
function shown(all: Domain[], own = { cited: 2, found: 0, of: 90 }, search = {}, { rows = asked(2), phase = null as string | null } = {}) {
  const props = { data: { domains: { all, own, rows }, report: { us: { host: "firm.example" } } }, id: "one", here: "/cited", search, phase, measuredAt: "", under: "what to know", next: "the next step", language: "pl", t: createTranslator(about) } as unknown as ComponentProps<typeof Sources>;
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(Sources, props)));
  return { html, hosts: [...html.matchAll(/href="https:\/\/([^/]+)\//g)].map(([, host]) => host) };
}

it("places that cite others stand first, and an answer nobody read does not make one of them", () => {
  const all = [domain("unread.example", 9, 0, { placed: 0 }), domain("full.example", 8, 8), domain("free.example", 5, 1), domain("rival.example", 4, 0, { rival: "Nowak" })];
  expect(shown(all).hosts).toEqual(["free.example", "unread.example", "full.example"]);
  expect(shown(all, undefined, { list: "rivals" }).hosts).toEqual(["rival.example"]);
  expect(shown(all, undefined, { list: "all" }).hosts).toHaveLength(4);
  expect(shown(all).html).toContain("Assistants cite your website in 2 of 90 buying answers.<");
});

it("the picture shows the ten cited most with ours among them, and how often the firm is named there only where that is known", () => {
  const all = Array.from({ length: 12 }, (_, i) => domain(`site-${i}.example`, 20 - i, 3, i ? {} : { placed: 0 }));
  const bars = (own: { cited: number; found: number; of: number }) => [...(shown(all, own).html.match(/data-testid="top-sources".*?<\/section>/)?.[0] ?? "").matchAll(/<li.*?<\/li>/g)].map(([row]) => row);
  const rows = bars({ cited: 18, found: 0, of: 90 });
  expect(rows).toHaveLength(10);
  const at = rows.findIndex((row) => row.includes("firm.example"));
  expect(rows[at]).toContain(en.analysis.ownSite);
  expect(rows[at]).toContain("18 of 90");
  expect([rows[0], rows[1]].map((row) => row.includes("you are there"))).toEqual([false, true]);
  // That ours is not cited is said in the sentence, once.
  expect(bars({ cited: 0, found: 0, of: 90 }).join()).not.toContain("firm.example");
});

it("every website is on one of the pages, and one past the end shows the last", () => {
  const all = Array.from({ length: 60 }, (_, i) => domain(`site-${i}.example`, 1, 0));
  const pages = ["1", "2", "3", "4"].map((sites) => shown(all, undefined, { sites }).hosts);
  expect(pages.map(({ length }) => length)).toEqual([15, 15, 15, 15]);
  expect(new Set(pages.flat()).size).toBe(60);
  expect(shown(all, undefined, { sites: "9" }).hosts).toEqual(pages[3]);
});

it("[U.1] nobody cites it, or somebody is cited most, is said only of more than one question and more than one assistant", () => {
  const [none, one] = [{ cited: 0, found: 0, of: 3 }, [domain("a.example", 3, 0)]];
  for (const rows of [asked(1), asked(1, 3), asked(3, 1)]) {
    const { html } = shown(one, none, {}, { rows });
    expect(html).toContain(en.analysis.cites.few);
    expect(html).not.toContain("in none of");
    expect(shown(one, { cited: 1, found: 0, of: 3 }, {}, { rows }).html).not.toContain('data-testid="top-sources"');
    expect(html).not.toContain('data-testid="top-sources"');
    expect(shown([], none, {}, { rows }).html).not.toContain(en.analysis.noSources);
  }
  expect(shown(one, none).html).toContain("in none of 3 buying answers.<");
  expect(shown([], none).html).toContain(en.analysis.noSources);
});

it("without an answer to count nothing is denied, and with only our website cited nobody says that there is no source", () => {
  const empty = shown([], { cited: 0, found: 0, of: 0 }, {}, { rows: [] }).html;
  expect(empty).toContain(en.analysis.cites.none);
  expect(empty).not.toContain(en.analysis.noSources);
  const ours = shown([], { cited: 2, found: 0, of: 5 }).html;
  expect(ours).toContain("in 2 of 5 buying answers.");
  expect(ours).not.toContain(en.analysis.noSources);
  expect(shown([], undefined, {}, { phase: "reading" }).html).toContain(en.score.conclusion.reading);
});
