import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { markCorrected } from "@/platform/db/corrected";
import { db } from "@/platform/db/client";
import { finding, question, questionSet, run, site } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import ConnectDataPage from "./connect/page";
import { siteCounts } from "./counts";
import ProfilePage from "./profile/page";
import TasksPage from "./tasks/page";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
vi.mock("next-intl/server", () => ({ getTranslations: async (namespace?: "nav") => createTranslator({ ...about, namespace }), getFormatter: async () => createFormatter(about), getLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(), redirect: (to: string) => { throw new Error(to); }, notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: { id: "member", role: "admin", reduceMotion: false } }) }));
// They have tests of their own; here only their place matters.
vi.mock("@/features/bing", () => ({ BingCard: () => "the card of Bing", Submissions: () => "the card of IndexNow" }));
vi.mock("@/features/bot-logs", () => ({ LogsCard: () => "the card of the logs" }));
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function html(screen: ReactNode) {
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], screen));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "");
}
const props = (id: string) => ({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) });
const tasks = async (id: string) => html(await TasksPage(props(id)));
const connections = async (id: string) => html(await ConnectDataPage(props(id)));

async function confirmed() {
  const by = await newMember();
  return { by, id: (await newSite("example.com", { confirmedAt: new Date(), confirmedBy: by })).id };
}
/** A site whose questions are approved, with its point zero. */
async function measured(status: "waiting" | "failed" | "done") {
  const { by, id } = await confirmed();
  const [set] = await db.insert(questionSet).values({ siteId: id, version: 1 }).returning();
  await db.insert(question).values(await asked(id, set.id, 1, "Kto naprawi ekspres?"));
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, set.id));
  const [{ id: runId }] = await db.insert(run).values({ siteId: id, kind: "point_zero", status, questionSetId: set.id }).returning();
  return { id, runId };
}

it("the tasks and their count in the menu follow a correction", async () => {
  const { id: siteId, runId } = await measured("done");
  const find = (code: string) => db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code, evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  await find("noindex");
  await markCorrected(siteId);
  expect(await tasks(siteId)).toContain(en.tasks.matter.noindex.title);
  expect((await siteCounts(siteId)).tasks).toBe(1);
  await find("sitemap_missing");
  expect(await tasks(siteId)).not.toContain(en.tasks.matter.sitemap.title);
  await markCorrected(siteId);
  // The menu may be drawn before the page, and it counts the same.
  expect((await siteCounts(siteId)).tasks).toBe(2);
  expect(await tasks(siteId)).toContain(en.tasks.matter.sitemap.title);
});

it.each([["waiting", "Audit zero is under way"], ["failed", "Audit zero did not succeed"]] as const)("a point zero that is %s has no list of tasks and no count, and says where it is", async (status, said) => {
  const { id } = await measured(status);
  const page = await tasks(id);
  expect(page).toContain(en.tasks.list.before);
  expect(page).toContain(said);
  expect(page).not.toContain("tasks-list");
  expect((await siteCounts(id)).tasks).toBeUndefined();
});

it("the settings of panels stand last in Connections, also before the questions are approved", async () => {
  const { id } = await confirmed();
  const page = await connections(id);
  const order = ['data-testid="google-card"', "the card of Bing", "the card of the logs", "the card of IndexNow", 'data-testid="owner-link"', 'data-testid="panel-settings"'].map((one) => page.indexOf(one));
  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  // The card of Google leads on while the site is set up; there is one next step.
  expect(page).toContain(en.google.skipOn);
  expect(page).not.toContain('data-testid="next-step"');
});

it("after point zero the card of Google has no step, and the next one is a link above it", async () => {
  const { id } = await measured("waiting");
  const page = await connections(id);
  expect(page).not.toContain(en.google.skipBack);
  expect(page).toContain('data-testid="panel-settings"');
  expect(page.indexOf('data-testid="next-step"')).toBeGreaterThan(-1);
  expect(page.indexOf('data-testid="next-step"')).toBeLessThan(page.indexOf('data-testid="google-card"'));
});

it("the profile waits to be checked as step 2, and once saved the page leads on and to the settings", async () => {
  const { id } = await newSite("example.com", { confirmedAt: null });
  const waiting = await html(await ProfilePage(props(id)));
  expect(waiting).toContain("Step 2 of 4: check the profile of the firm");
  expect(waiting).not.toContain('data-testid="next-step"');
  await expect(connections(id)).rejects.toThrow(`/sites/${id}/profile`);
  await db.delete(site);
  const saved = await html(await ProfilePage(props((await confirmed()).id)));
  expect(saved).toContain("The profile is saved.");
  expect(saved).toMatch(/href="\/sites\/[0-9a-f-]+\/settings"/);
  expect(saved.match(/data-testid="next-step"/g)).toHaveLength(1);
});
