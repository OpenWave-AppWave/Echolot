import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import pl from "../../../messages/pl.json";
import type { Setup } from "./nav";
import { SetupSteps } from "./setup-steps";

const at = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => at.path }));

const html = (setup: Setup) => renderToStaticMarkup(createElement(NextIntlClientProvider, { locale: "pl", messages: pl } as unknown as ComponentProps<typeof NextIntlClientProvider>, createElement(SetupSteps, { setup })));
const steps = (setup: Setup) => [...html(setup).matchAll(/<li.*?<\/li>/g)].map(([one]) => one.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
const links = (setup: Setup) => [...html(setup).matchAll(/href="([^"]*)"/g)].map(([, href]) => href);
const site = { id: "one", isConfirmed: true, data: null, hasQuestions: false } as const;

it("a site that is not added yet has four steps in words, and the first one is open", () => {
  const setup = { isConfirmed: false, data: null, hasQuestions: false };
  expect(steps(setup)).toEqual(["1 Strona", "2 Firma", "3 Dane", "4 Pytania"]);
  expect(links(setup)).toEqual([]);
  expect(html(setup)).toMatch(/<li aria-current="step"[^>]*>.*?Strona/);
  expect(html(setup)).not.toContain(pl.setup.rest);
});

it("the firm can be opened at once, its data and the questions once it is confirmed", () => {
  expect(steps({ ...site, isConfirmed: false })).toEqual(["1 Strona gotowe", "2 Firma", "3 Dane", "4 Pytania"]);
  expect(links({ ...site, isConfirmed: false })).toEqual(["/sites/one/profile"]);
  expect(links(site)).toEqual(["/sites/one/profile", "/sites/one/connect", "/sites/one/questions"]);
  expect(html(site)).toContain(pl.setup.rest);
});

it.each([[null, "3 Dane"], ["done", "3 Dane gotowe"], ["attention", "3 Dane wymaga uwagi"], ["skipped", "3 Dane pominięte"]] as const)("data that is %s reads: %s", (data, said) => {
  expect(steps({ ...site, data })[2]).toBe(said);
});

it("approved questions are done also when no source is connected", () => {
  expect(steps({ ...site, hasQuestions: true })).toEqual(["1 Strona gotowe", "2 Firma gotowe", "3 Dane", "4 Pytania gotowe"]);
});

it("the step that is open is the current one", () => {
  at.path = "/sites/one/questions";
  expect(html(site).match(/<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/)?.[1]).toBe("Pytania");
});

it("while the audit runs it says that the tasks come after it", () => {
  expect(html("audit")).toContain("Zadania pojawią się tu po audycie zero.");
  expect(steps("audit")).toEqual([]);
});
