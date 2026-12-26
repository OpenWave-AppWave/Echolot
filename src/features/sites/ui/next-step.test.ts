import { createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../../../messages/en.json";
import type { Words } from "./flow-text";
import { NextStep, type TaskStep } from "./next-step";

type Site = Parameters<typeof NextStep>[0]["site"];
const t = createTranslator({ locale: "en", messages: en }) as unknown as Words["t"];
const start = createElement("button", { "data-variant": "default" }, "Start audit zero");
const shown = (task: TaskStep, pointZero: Site["pointZero"] = null, withStart = true) => renderToStaticMarkup(NextStep({ site: { id: "site-1", confirmedAt: new Date(), questionsApproved: true, pointZero } as unknown as Site, t, task, start: withStart ? start : undefined }));
const TASK = { title: "Add a title", href: "/x", number: 1, of: 2 };
const audit = (status: NonNullable<Site["pointZero"]>["status"]) => ({ id: "run-1", status });
/** Buttons and links that look like one. */
const actions = (html: string) => [...html.matchAll(/<(?:a|button)[^>]*>([^<]*)</g)].map(([, name]) => name);

it("[E.9] a scored site without a task has nothing to do now, and one that nobody scored waits for its audit", () => {
  expect(shown("nothing")).toContain("There is nothing to do now.");
  expect(actions(shown("nothing", audit("done")))).toEqual([]);
  expect(shown(null)).toContain("audit zero is left");
  expect(shown(TASK, audit("done"))).toContain("Task 1 of 2: Add a title");
});

describe("[E.3] the way through audit zero", () => {
  it.each([
    ["not started", null, null, ["Start audit zero"]],
    ["queued", null, audit("queued"), []],
    ["measuring", null, audit("running"), []],
    ["waiting for a tool", null, audit("waiting"), []],
    ["failed", null, audit("failed"), ["Start audit zero"]],
    ["ended without a score", null, audit("partial"), ["See the report"]],
    ["ended with tasks", TASK, audit("done"), ["Start with task 1"]],
    ["ended in part, with tasks", TASK, audit("partial"), ["Start with task 1"]],
  ] as const)("%s: at most one button, and it leads on", (_, task, pointZero, expected) => {
    expect(actions(shown(task, pointZero))).toEqual(expected);
  });

  it("a page without the control leads to the one that has it", () => {
    expect(shown(null, null, false)).toMatch(/<a [^>]*href="\/sites\/site-1"[^>]*>Next: audit zero</);
  });
});

it("a profile that waits leads to its own page, and audit zero has no step number", () => {
  const waiting = renderToStaticMarkup(NextStep({ site: { id: "site-1", confirmedAt: null, questionsApproved: false, pointZero: null } as unknown as Site, t }));
  expect(waiting).toContain("Step 2 of 4");
  expect(waiting).toContain('href="/sites/site-1/profile"');
  for (const pointZero of [null, audit("running"), audit("failed"), audit("partial")]) expect(shown(null, pointZero)).not.toMatch(/Step|undefined/);
});
