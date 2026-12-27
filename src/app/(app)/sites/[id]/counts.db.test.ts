import { eq } from "drizzle-orm";
import { createFormatter, createTranslator } from "next-intl";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { markCorrected } from "@/platform/db/corrected";
import { db } from "@/platform/db/client";
import { finding, question, questionSet, run, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { siteCounts } from "./counts";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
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

it.each(["waiting", "failed"] as const)("a point zero that is %s gives no count of tasks", async (status) => {
  expect((await siteCounts((await measured(status)).id)).tasks).toBeUndefined();
});
