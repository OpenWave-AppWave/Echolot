import { existsSync } from "node:fs";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import pl from "../../../messages/pl.json";
import { AppShell } from "@/components/app-shell";
import { countOf, instanceNav, NAV_ICONS, siteNav, type SiteState, unknownIn } from "./nav";

const at = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path }));

const menu = (locale: "en" | "pl", state?: SiteState) => siteNav("one", createTranslator({ locale, messages: locale === "en" ? en : (pl as unknown as typeof en) }), state);
/** The label the frame marks as the open page. */
function current(path: string, nav = menu("en"), footer = [] as (typeof nav)[number]["items"]) {
  at.path = path;
  const groups = [...nav, { items: footer }].map((group) => ({ ...group, items: group.items.map(({ href, label, exact, also }) => ({ href, label, exact, also })) }));
  const shell = createElement(AppShell, { brand: "", nav: groups } as ComponentProps<typeof AppShell>);
  const html = renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "en", messages: en } as unknown as ComponentProps<typeof NextIntlClientProvider>, shell));
  return [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/g)].map(([, label]) => label.replace(/<[^>]+>/g, ""));
}

describe("the menu of a site", () => {
  it("has its pages in the order of the method", () => {
    expect(menu("pl").map(({ label, items }) => [label, items.map((item) => item.label)])).toEqual([
      [undefined, ["Przegląd", "Zadania", "Zmiany i alerty"]],
      ["Skąd to wiemy", ["Co mówi AI", "Google", "Pytania", "Nowe tematy", "Konkurencja", "Ruch i boty"]],
      ["Moja firma", ["Fakty", "Wizytówka i opinie", "Połączenia"]],
      ["Aplikacja", ["Samouczki", "Skąd są dane", "Koszt i rytm", "Ustawienia"]],
    ]);
  });

  it.each(["en", "pl"] as const)("has no two labels alike in %s, also beside the switcher", (locale) => {
    const { nav, addSite, setup } = locale === "en" ? en : pl;
    const labels = [...menu(locale).flatMap(({ label, items }) => [...(label ? [label] : []), ...items.map((item) => item.label)]), nav.allSites, nav.settings, addSite.title];
    expect(new Set(labels).size).toBe(labels.length);
    // Before point zero the steps stand above it.
    const early = [setup.site, setup.firm, setup.data, setup.questions, ...menu(locale, { stage: "setup", isConfirmed: true, isMeasured: true }).flatMap(({ label, items }) => [...(label ? [label] : []), ...items.map((item) => item.label)])];
    expect(new Set(early).size).toBe(early.length);
  });

  it("leads only to pages that exist, each with its own icon", () => {
    const items = menu("en").flatMap((group) => group.items);
    for (const { href } of items) expect(existsSync(`src/app/(app)${href.replace("/sites/one", "/sites/[id]")}/page.tsx`), href).toBe(true);
    expect(new Set(items.map(({ icon }) => NAV_ICONS[icon])).size).toBe(items.length);
  });

  it.each([
    ["", "Overview"],
    ["/runs/two", "Overview"],
    ["/round", "Overview"],
    ["/tasks", "Tasks"],
    ["/tasks/two", "Tasks"],
    ["/changes", "Changes and alerts"],
    ["/ai", "What AI says"],
    ["/ai/answers", "What AI says"],
    ["/ai/said", "What AI says"],
    ["/ai/cited", "What AI says"],
    ["/google", "Google"],
    ["/facts", "Facts"],
    ["/topics", "New topics"],
    ["/competitors", "Competitors"],
    ["/listing", "Listing and reviews"],
    ["/connect", "Connections"],
    ["/guides", "Tutorials"],
    ["/settings", "Settings"],
    ["/profile", "Settings"],
  ])("on %s the current item is %s", (path, label) => {
    expect(current(`/sites/one${path}`)).toEqual([label]);
  });

  const APP = ["Tutorials", "Where the data comes from", "Cost and rhythm", "Settings"];
  it.each([
    ["setup", false, false, ["Overview", ...APP]],
    ["setup", false, true, ["Overview", "What AI says", ...APP]],
    ["setup", true, false, ["Overview", "Google", "Traffic and bots", "Facts", ...APP]],
    ["setup", true, true, ["Overview", "What AI says", "Google", "Traffic and bots", "Facts", ...APP]],
    ["audit", true, true, ["Overview", "What AI says", "Google", "Questions", "Traffic and bots", "Facts", "Connections", ...APP]],
    ["ready", true, true, ["Overview", "Tasks", "Changes and alerts", "What AI says", "Google", "Questions", "New topics", "Competitors", "Traffic and bots", "Facts", "Connections", ...APP]],
  ] as const)("in the stage %s (confirmed: %s, measured: %s) it holds what has something to show", (stage, isConfirmed, isMeasured, labels) => {
    const groups = menu("en", { stage, isConfirmed, isMeasured });
    expect(groups.flatMap(({ items }) => items.map(({ label }) => label))).toEqual(labels);
    expect(groups.every(({ items }) => items.length > 0)).toBe(true);
  });

  it("has the listing only for a firm that customers look for in its city", () => {
    const has = (servesPlace?: boolean) => menu("en", { stage: "ready", isConfirmed: true, isMeasured: true, servesPlace }).flatMap(({ items }) => items).some(({ href }) => href.endsWith("/listing"));
    expect([has(true), has(false), has()]).toEqual([true, false, false]);
  });

  it("the profile is a step before point zero, and no item is current for it", () => {
    expect(current("/sites/one/profile", menu("en", { stage: "setup", isConfirmed: true, isMeasured: false }))).toEqual([]);
  });

  it("an address that is no page of a site has no current item", () => {
    expect(current("/sites/one/nowhere")).toEqual([]);
  });
});

describe("the count of an item", () => {
  const say = (locale: "en" | "pl") => createTranslator({ locale, messages: locale === "en" ? en : (pl as unknown as typeof en), namespace: "nav" });

  it("says what waits, and nothing when nothing does or before the counts came", () => {
    const counts = { tasks: 2, changes: 22 };
    expect(countOf("tasks", counts, say("en"))).toEqual({ count: 2, countLabel: "2 tasks for now" });
    expect(countOf("tasks", counts, say("pl"))).toEqual({ count: 2, countLabel: "2 zadania na teraz" });
    expect(countOf("changes", counts, say("en"))).toEqual({ count: 22, countLabel: "22 things to look at" });
    expect(countOf("changes", counts, say("pl"))).toEqual({ count: 22, countLabel: "22 sprawy do sprawdzenia" });
    expect(countOf("tasks", { ...counts, tasks: 0 }, say("en"))).toEqual({});
    expect(countOf(undefined, counts, say("en"))).toEqual({});
    expect(countOf("tasks", undefined, say("en"))).toEqual({});
  });

  it("an unknown one is said in words, without a number, and named in the line under the menu; none is not unknown", () => {
    const counts = { tasks: 0, changes: undefined };
    expect(countOf("changes", counts, say("en"))).toEqual({ countLabel: "not known how much waits" });
    expect(countOf("changes", counts, say("pl"))).toEqual({ countLabel: "nie wiadomo, ile czeka" });
    expect(unknownIn(menu("en"), counts)).toEqual(["Changes and alerts"]);
    expect(unknownIn(menu("en"), { tasks: 0, changes: 0 })).toEqual([]);
    expect(unknownIn(menu("en"), undefined)).toEqual([]);
    // An item the menu does not have yet is not named.
    expect(unknownIn(menu("en", { stage: "setup", isConfirmed: true, isMeasured: false }), counts)).toEqual([]);
  });

  it("stands on the tasks and on the alerts, and only the alerts need attention", () => {
    expect(menu("en").flatMap(({ items }) => items).filter(({ counted }) => counted).map(({ counted, countTone }) => [counted, countTone])).toEqual([["tasks", undefined], ["changes", "attention"]]);
  });
});

it("the settings of the app are current also where its tools are connected", () => {
  const { nav, footer } = instanceNav([{ id: "one", name: "example.com" }], { allSites: "All sites", settings: "App settings" });
  expect(current("/connect", nav, footer)).toEqual(["App settings"]);
  expect(current("/sites", nav, footer)).toEqual(["All sites"]);
});
