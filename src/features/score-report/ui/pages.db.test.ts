import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { run, runScore, site, task } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { nextTask, SiteResult } from "./site-result";
import { TaskPage } from "./task-page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const shown = (page: ReactNode) => renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
async function measured(siteId: string, minutesAgo: number, { isScored = true, kind = "trial" as "trial" | "point_zero" } = {}) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", createdAt: new Date(Date.now() - minutesAgo * 60_000) }).returning();
  const stages = [1, 2, 3, 4, 5].map((stage) => ({ stage, points: 3, verdict: "works", decided: [], missing: [], unread: [] }));
  if (isScored) await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: 1, score: 100, stages, gate: [], inputs: {} });
}
const work = async (siteId: string, more: Partial<typeof task.$inferInsert>) => (await db.insert(task).values({ siteId, matter: "title", place: `/${crypto.randomUUID()}`, stage: 3, strength: "medium", impact: 2, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons: [], ...more }).returning())[0].id;

it("[E.4] a task that is done, dismissed or gone says what to do next, and an open one does not", async () => {
  const { id: siteId } = await newSite("example.com");
  const page = async (more: Partial<typeof task.$inferInsert>) => shown(await TaskPage({ siteId, taskId: await work(siteId, more), nextStep: "what comes next" }));
  for (const more of [{ state: "done", doneHow: "seen", doneAt: new Date() }, { state: "dismissed" }, { goneAt: new Date() }] as const) expect(await page(more)).toContain("what comes next");
  expect(await page({})).not.toContain("what comes next");
});

it("[E.9] a scored site without a task has nothing to do now; before the first score nobody knows", async () => {
  const { id: siteId } = await newSite("example.com");
  expect(await nextTask(siteId)).toBeNull();
  await measured(siteId, 9);
  expect(await nextTask(siteId)).toBeNull();
  await measured(siteId, 5, { kind: "point_zero" });
  expect(await nextTask(siteId)).toBe("nothing");
  await work(siteId, {});
  expect(await nextTask(siteId)).toMatchObject({ number: 1, of: 1 });
});

it("[E.1] says after every run that scores are compared later, and of a run without a score that it has none", async () => {
  const { id: siteId } = await newSite("example.com");
  for (const minutes of [9, 5]) {
    await measured(siteId, minutes);
    expect(shown(await SiteResult({ id: siteId, search: {} }))).toContain("Comparing scores over time comes in a later version.");
  }
  await measured(siteId, 1, { isScored: false });
  const html = shown(await SiteResult({ id: siteId, search: {} }));
  expect(html).toContain("ended without a score");
  expect(html).not.toContain("by itself");
});
