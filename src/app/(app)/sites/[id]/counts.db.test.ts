import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { NextPanel } from "@/features/score-report";
import { markCorrected } from "@/platform/db/corrected";
import { db } from "@/platform/db/client";
import { finding, question, questionSet, round, run, site, task, taskDecision } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { siteCounts } from "./counts";
import { roundNow } from "./next";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member", role: "admin", reduceMotion: false } }) }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** A site whose questions are approved, with its point zero. */
async function measured(status: "waiting" | "failed" | "done") {
  const by = await newMember();
  const { id } = await newSite("example.com", { confirmedAt: new Date(), confirmedBy: by, workerSeenAt: new Date() });
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  await db.insert(question).values({ ...(await asked(id, set.id, 1, "Kto naprawi ekspres?")), basket: "buying" });
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status, questionSetId: set.id }).returning();
  return { id, runId };
}

it("the count of tasks in the menu follows a correction, also when it is drawn before the page", async () => {
  const { id: siteId, runId } = await measured("done");
  const find = (code: string) => db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code, evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  await find("noindex");
  await markCorrected(siteId);
  expect((await siteCounts(siteId)).tasks).toBe(1);
  await find("sitemap_missing");
  await markCorrected(siteId);
  expect((await siteCounts(siteId)).tasks).toBe(2);
});

it("[E.6] during a round the count of tasks is that of the open tasks in the panel, whatever else waits in the queue", async () => {
  const { id: siteId, runId } = await measured("done");
  const find = (code: string) => db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code, evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  for (const code of ["noindex", "sitemap_missing"]) await find(code);
  await markCorrected(siteId);
  await siteCounts(siteId);
  const taskIds = (await db.select({ id: task.id }).from(task).where(eq(task.siteId, siteId))).map(({ id }) => id);
  expect(taskIds).toHaveLength(2);
  await db.delete(round).where(eq(round.siteId, siteId));
  await db.insert(round).values({ siteId, number: 1, taskIds, openedAt: new Date(Date.now() - 60_000) });
  await db.insert(taskDecision).values({ taskId: taskIds[0], kind: "done", at: new Date() });
  await db.update(task).set({ state: "done", doneHow: "person", doneAt: new Date() }).where(eq(task.id, taskIds[0]));
  // A new matter waits for the next round.
  await find("no_https");
  await markCorrected(siteId);
  const { tasks } = await siteCounts(siteId);
  expect(await db.$count(task, eq(task.siteId, siteId))).toBe(3);
  const page = renderToStaticMarkup(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], await NextPanel({ siteId, round: await roundNow(siteId) })));
  const open = taskIds.filter((id) => page.includes(`/tasks/${id}`)).length - (page.match(new RegExp(`aria-label="${en.rounds.closed.done}"`, "g"))?.length ?? 0);
  expect([tasks, open]).toEqual([1, 1]);
});

it.each(["waiting", "failed"] as const)("a point zero that is %s gives no count of tasks", async (status) => {
  expect((await siteCounts((await measured(status)).id)).tasks).toBeUndefined();
});
