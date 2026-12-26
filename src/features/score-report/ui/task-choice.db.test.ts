import { eq } from "drizzle-orm";
import { createFormatter, createTranslator } from "next-intl";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../messages/en.json";
import { db } from "@/platform/db/client";
import { site, task } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { choiceOf } from "./task-choice";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member" } }) }));

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

it("offers the versions of an open task only, with pages of the website as paths", async () => {
  const { id: siteId } = await newSite("example.com");
  const sides = [{ factId: null, value: "240 zł", address: "https://example.com/cennik" }, { factId: null, value: "300 zł", address: "/" }];
  const [{ id }] = await db.insert(task).values({ siteId, matter: "facts_agree", place: "Audit", stage: 4, strength: "strong", impact: 3, effort: "s", owner: "us", area: "content", phase: "F5", isGuess: false, reasons: [{ code: "price_differs", stage: 4, details: { sides }, evidence: "hypothesis", tool: "read_website", measuredAt: new Date().toISOString(), rawResponseId: null }] }).returning();

  expect(await choiceOf(siteId, id)).toMatchObject({ type: "price", subject: "Audit", confirmed: false, values: [{ value: "240 zł", page: "/cennik" }, { value: "300 zł", page: "/" }] });
  expect(await choiceOf(siteId, "no-such")).toBeNull();
  await db.update(task).set({ state: "dismissed" }).where(eq(task.id, id));
  expect(await choiceOf(siteId, id)).toBeNull();
});
