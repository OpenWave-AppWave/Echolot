import { createFormatter, createTranslator } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import en from "../../../../messages/en.json";
import { siteTime, type Words } from "./flow-text";
import { plannedText } from "./next-planned";
import { NextStep, type TaskStep } from "./next-step";

type Site = Parameters<typeof NextStep>[0]["site"];
const t = createTranslator({ locale: "en", messages: en }) as unknown as Words["t"];
const now = new Date("2026-12-26T12:00:00Z");
const words = { t, format: createFormatter({ locale: "en", timeZone: "UTC" }), now, timeZone: "UTC" } as unknown as Words;
const start = createElement("button", { "data-variant": "default" }, "Start audit zero");
const shown = (task: TaskStep, pointZero: Site["pointZero"] = null, withStart = true) => renderToStaticMarkup(NextStep({ site: { id: "site-1", confirmedAt: new Date(), questionsApproved: true, pointZero } as unknown as Site, words, task, start: withStart ? start : undefined }));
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
    ["ended with tasks", TASK, audit("done"), ["Go to task 1"]],
    ["ended in part, with tasks", TASK, audit("partial"), ["Go to task 1"]],
  ] as const)("%s: at most one button, and it leads on", (_, task, pointZero, expected) => {
    expect(actions(shown(task, pointZero))).toEqual(expected);
  });

  it("a page without the control leads to the one that has it", () => {
    expect(shown(null, null, false)).toMatch(/<a [^>]*href="\/sites\/site-1"[^>]*>Next: audit zero</);
  });
});

it("a profile that waits leads to its own page, and audit zero has no step number", () => {
  const waiting = renderToStaticMarkup(NextStep({ site: { id: "site-1", confirmedAt: null, questionsApproved: false, pointZero: null } as unknown as Site, words }));
  expect(waiting).toContain("Step 2 of 4");
  expect(waiting).toContain('href="/sites/site-1/profile"');
  for (const pointZero of [null, audit("running"), audit("failed"), audit("partial")]) expect(shown(null, pointZero)).not.toMatch(/Step|undefined/);
});

type Row = NonNullable<Parameters<typeof NextStep>[0]["rows"]>[number];
const step = (state: Row["state"], runId = "run-1") => ({ id: "read", kind: "step", state, runId }) as Row;
const console_ = (state: Row["state"]) => ({ id: "gsc", kind: "source", source: "gsc", state }) as Row;
const running = (status: NonNullable<Site["pointZero"]>["status"], rows: Row[]) => renderToStaticMarkup(NextStep({ site: { id: "site-1", confirmedAt: new Date(), questionsApproved: true, pointZero: audit(status) } as unknown as Site, words, rows }));

it("an audit that waits for a person says so with the reason, and promises nothing", () => {
  const stopped = running("waiting", [step("attention")]);
  expect(stopped).toContain("Audit zero has stopped and waits for you. ");
  expect(stopped).toContain("Reason: ");
  expect(actions(stopped)).toEqual([]);
  // Still measuring beside a step that needs somebody, and a worker that stands still.
  const silent = { id: "worker", kind: "worker", state: "attention", since: null } as Row;
  for (const html of [running("running", [step("attention"), step("live")]), running("running", [silent, step("waiting")]), running("queued", [silent])]) {
    expect(html).toContain("Part of audit zero waits for a person. ");
    expect(html).not.toContain("You do not have to do anything");
  }
  expect(running("queued", [silent])).toContain(en.runs.workerNever);
  // Held for its provider, and a step of another run.
  for (const html of [running("waiting", [step("waiting")]), running("waiting", [step("attention", "other")])]) expect(html).toContain(en.addSite.stepAuditRuns);
});

it("while audit zero runs, offers Search Console only when it is off", () => {
  for (const rows of [[], [console_("off")]]) expect(running("running", rows)).toMatch(/<a [^>]*href="\/sites\/site-1\/connect"/);
  for (const rows of [[console_("done")], [console_("attention")]]) expect(actions(running("running", rows))).toEqual([]);
  expect(actions(running("failed", []))).not.toContain(en.addSite.connectMeanwhile);
});

it("names the next planned reading, says a late one is late, and that none is planned", () => {
  const plan = (days: number, runKind = "cycle") => ({ id: `plan-${days}`, kind: "plan", state: "waiting", runKind, at: new Date(now.getTime() + days * 86_400_000) }) as Row;
  expect(plannedText([plan(-1), plan(2)], words)).toMatch(/^Next planned reading: repeat measurement, Monday/);
  expect(plannedText([plan(-1)], words)).toBe(t("runs.overdue", { run: t("runs.kinds.cycle"), when: siteTime(new Date(now.getTime() - 86_400_000), words) }));
  // The status line says that nothing is planned.
  expect(plannedText([], words)).toBeNull();
  // Telling search engines reads nothing.
  expect(plannedText([plan(1, "submission"), plan(2)], words)).toMatch(/^Next planned reading: repeat measurement/);
  expect(plannedText([plan(1, "submission")], words)).toBeNull();
  // The daily look at the website is no measurement.
  expect(plannedText([plan(1, "drift"), plan(2)], words)).toMatch(/^Next planned reading: repeat measurement/);
});

it("[E.1] [E.7] with a round the next step names it, and one that waits has at most one action", () => {
  expect(shown({ ...TASK, round: 2 }, audit("done"))).toContain("Round 2, task 1 of 2: Add a title");
  const quiet = shown({ said: "Nothing to do until October 28.", label: "See what we check", href: "/round", isQuiet: true }, audit("done"));
  expect(quiet).toContain("Nothing to do until October 28.");
  expect(actions(quiet)).toEqual(["See what we check"]);
  expect(quiet).not.toContain("bg-primary text-primary-foreground");
  const due = shown({ said: "Round 1 has its result.", label: "See the result", href: "/round", isQuiet: false }, audit("done"));
  expect(actions(due)).toEqual(["See the result"]);
  expect(due).toMatch(/bg-primary text-primary-foreground/);
});
