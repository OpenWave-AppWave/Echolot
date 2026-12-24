import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import en from "../../../../messages/en.json";
import type { Words } from "./flow-text";
import { NextStep, type TaskStep } from "./next-step";

const site = { id: "site-1", confirmedAt: new Date(), questionsApproved: true } as unknown as Parameters<typeof NextStep>[0]["site"];
const t = createTranslator({ locale: "en", messages: en }) as unknown as Words["t"];
const shown = (task: TaskStep) => renderToStaticMarkup(NextStep({ site, t, task }));

it("[E.9] a scored site without a task has nothing to do now, and one that nobody scored waits for its audit", () => {
  expect(shown("nothing")).toContain("There is nothing to do now.");
  expect(shown("nothing")).not.toMatch(/zero audit|<button|<a /);
  expect(shown(null)).toMatch(/<button[^>]* disabled/);
  expect(shown({ title: "Add a title", href: "/x", number: 1, of: 2 })).toContain("Task 1 of 2: Add a title");
});
