import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { createFormatter, createTranslator, NextIntlClientProvider } from "next-intl";
import { createElement, type ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { db } from "@/platform/db/client";
import { logSource, modelCall, run, runPlan, runStep, site } from "@/platform/db/schema";
import { newSite } from "@/test/sites";
import { CostAndRhythm } from ".";
import { thresholdAction } from "./actions/threshold";
import { costsOf } from "./read";

const about = { locale: "en", messages: en, timeZone: "Europe/Warsaw" } as const;
const { member } = vi.hoisted(() => ({ member: { role: "member" } }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => createTranslator(about), getFormatter: async () => createFormatter(about) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), notFound: () => { throw new Error("not found"); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/platform/auth/session", () => ({ requireMember: async () => ({ user: member }), requireAdmin: async () => { if (member.role !== "admin") throw new Error("admins only"); } }));
vi.mock("./actions/raise", () => ({ raiseLimitAction: vi.fn() }));
vi.mock("@/components/toast", () => ({ useToast: () => () => {} }));
// The real one draws into the page of a browser.
vi.mock("@/platform/shell/address-sheet", () => ({ AddressSheet: ({ children }: { children: ReactNode }) => createElement("dialog", null, children) }));
beforeEach(async () => {
  member.role = "member";
  await db.delete(site);
});
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

/** The words of the page, as somebody reads them. */
async function words(siteId: string, search: Record<string, string> = {}) {
  const page = createElement(CostAndRhythm, { siteId, search, estimate: (kind) => `[estimate of ${kind}]`, rhythm: "[rhythm]" });
  const stream = await renderToReadableStream(createElement(NextIntlClientProvider, about as unknown as Parameters<typeof NextIntlClientProvider>[0], page));
  await stream.allReady;
  return (await new Response(stream).text()).replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
}

/** A trial that read 120 of 309 answers, as deep as its limit let it. */
async function stopped(code: string) {
  const { id: siteId } = await newSite("costs.example");
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "trial", status: "waiting", readingLimit: "1" }).returning();
  const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 0, key: "read_answers", provider: "openrouter", status: "waiting", errorCode: code, done: 120, total: 309 }).returning();
  const call = { siteId, runStepId, job: "read_answer", modelAsked: "example/reader", modelReturned: "example/reader", promptVersion: 2, settledAt: new Date() };
  await db.insert(modelCall).values([{ ...call, unit: "1", state: "done", tokensIn: 12_000, tokensOut: 900, tokensCached: 3000, cost: "0.9" }, { ...call, unit: "2", state: "unknown" }]);
  return { siteId, runId };
}

it("[U.5] a run at its limit says what is read and what is not, and only an admin is offered to raise it", async () => {
  const { siteId } = await stopped("reading_limit");
  const seen = await words(siteId);
  expect(seen).toContain("Reading the answers: 120 of 309 done, 189 left");
  expect(seen).toContain("Spent on the language model: at least $0.90. The limit of this work: $1.00.");
  expect(seen).toContain("stopped at the limit");
  expect(seen).toContain("An admin can raise the limit.");
  expect(seen).not.toContain("and finish");
  member.role = "admin";
  expect(await words(siteId)).toContain("Raise the limit to $2.00 and finish");
});

it("[U.5] once the limit is raised nobody is asked again", async () => {
  member.role = "admin";
  const { siteId } = await stopped("limit_raised");
  const seen = await words(siteId);
  expect(seen).toContain("The limit is raised");
  expect(seen).not.toContain("and finish");
  expect(seen).toContain("in the queue");
  expect(seen).not.toContain("stopped at the limit");
  expect(seen).not.toContain("waits for a person");
});

it("[U.5] a run opens into its jobs; a run of the version before, without tokens of the cache, says no data", async () => {
  const { siteId, runId } = await stopped("reading_limit");
  const seen = await words(siteId, { run: runId });
  expect(seen).toMatch(/Reading the answers 2 calls at least \$0\.90 at least 12,000 at least 900 at least 3,000/);
  expect(seen).toContain("DataForSEO: nothing asked");
  const [{ id: old }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done" }).returning();
  const [step] = await db.insert(runStep).values({ runId: old, position: 0, key: "read_answers", status: "done" }).returning();
  await db.insert(modelCall).values({ siteId, runStepId: step.id, unit: "1", job: "read_answer", modelAsked: "example/reader", modelReturned: "example/reader", promptVersion: 1, state: "done", tokensIn: 11_000, tokensOut: 800, cost: "0.05", settledAt: new Date() });
  expect(await words(siteId, { run: old })).toMatch(/Reading the answers 1 call \$0\.05 11,000 800 no data/);
});

it("[U.5] [U.8] the next measurement stands with its estimate, and what is not planned is not promised", async () => {
  const { id: siteId } = await newSite("next.example", { timeZone: "Europe/Warsaw" });
  const before = await words(siteId);
  expect(before).toContain("Next: audit zero.");
  expect(before).toContain("[estimate of point_zero]");
  expect(before).not.toContain("[rhythm]");
  expect(before).toContain("Nothing has been measured yet.");
  expect(before).toContain("After phrases are approved on the page Google: every day for the first 7 days");
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done" });
  const after = await words(siteId);
  expect(after).toContain("[estimate of cycle]");
  expect(after).toContain("[rhythm]");
  expect(after).toContain("It is not planned: repeating is switched off.");
  // A plan left behind says nothing while the rhythm is off.
  await db.insert(runPlan).values({ siteId, kind: "cycle", startsAt: new Date("2027-01-04T06:00:00Z") });
  expect(await words(siteId)).not.toContain("Planned for");
  await db.update(site).set({ measureSince: new Date() });
  const on = await words(siteId);
  expect(on).toContain("Planned for Jan 4, 2027, 7:00 AM.");
  expect(on).toContain("14 days after a planned change, and 30 days after the last measurement at the latest. Paid. Next time: Jan 4, 2027, 7:00 AM.");
  await db.update(site).set({ autoPausedAt: new Date() });
  expect(await words(siteId)).toContain("It waits: paid readings are switched off.");
});

it("begins with the sum of every run, also of those on the next page, and says when it is too low", async () => {
  const { id: siteId } = await newSite("sum.example", { timeZone: "UTC" });
  const paid = async (kind: "point_zero" | "analysis" | "positions", cost: string | null, day: number) => {
    const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done", createdAt: new Date(Date.UTC(2026, 10, day, 12)) }).returning();
    const [{ id: runStepId }] = await db.insert(runStep).values({ runId, position: 0, key: "read_answers", status: "done" }).returning();
    await db.insert(modelCall).values({ siteId, runStepId, unit: "1", job: "read_answer", modelAsked: "example/reader", promptVersion: 1, ...(cost === null ? { state: "unknown" as const } : { state: "done" as const, modelReturned: "example/reader", tokensIn: 1, tokensOut: 1 }), cost, settledAt: new Date() });
  };
  // Nothing was run, so there is no sum, and no zero.
  const before = await words(siteId);
  expect(before).toContain("Nothing has been measured yet.");
  expect(before).not.toMatch(/So far|Last measurement|\$0\.00/);
  await paid("point_zero", "4.1246", 1);
  await db.insert(run).values(Array.from({ length: 25 }, (_, i) => ({ siteId, kind: "analysis" as const, status: "done" as const, createdAt: new Date(Date.UTC(2026, 10, 2, i)) })));
  await paid("analysis", "2", 4);
  const seen = await words(siteId);
  expect(seen).toMatch(/So far: \$6\.12\. Total \$ ?6\.12 Last measurement \$ ?4\.12 point zero, Nov 1 Next, estimate up to/);
  expect((await costsOf(siteId, 1))?.pages).toBe(2);
  // What is paid for besides, or not known, is in no row: the sum says so.
  await paid("positions", "0.3", 5);
  expect(await words(siteId)).toMatch(/So far: at least \$6\.12\. Total \$ ?6\.12 at least Last/);
  await db.delete(run).where(eq(run.kind, "positions"));
  await paid("analysis", null, 6);
  expect(await words(siteId)).toContain("So far: at least $6.12.");
});

it("shows 25 runs at once and the rest on the next page; an address that is no site is not found", async () => {
  const { id: siteId } = await newSite("pages.example");
  await db.insert(run).values(Array.from({ length: 26 }, (_, i) => ({ siteId, kind: "analysis" as const, status: "done" as const, createdAt: new Date(Date.UTC(2026, 10, i + 1)) })));
  // One that goes on by itself is no measurement.
  await db.insert(run).values({ siteId, kind: "drift", status: "done" });
  expect((await words(siteId)).match(/reading of answers/g)).toHaveLength(25);
  expect((await words(siteId, { page: "2" })).match(/reading of answers/g)).toHaveLength(1);
  await expect(CostAndRhythm({ siteId: randomUUID(), search: {}, estimate: () => null })).rejects.toThrow("not found");
});

it("says the logs arrive once a sender has called, though the source keeps no such state", async () => {
  const { id: siteId } = await newSite("logs.example");
  expect((await costsOf(siteId, 1))?.hasLogs).toBe(false);
  await db.insert(logSource).values({ siteId, kind: "server", tokenHash: randomUUID() });
  expect((await costsOf(siteId, 1))?.hasLogs).toBe(false);
  await db.update(logSource).set({ heartbeatAt: new Date() });
  expect((await costsOf(siteId, 1))?.hasLogs).toBe(true);
});

it("[F9.1] an admin sets from how many points a drop is an alert, a member only sees it, and nobody sets nonsense", async () => {
  const { id: siteId } = await newSite("threshold.example");
  const [{ id: other }, stored] = [await newSite("other.example"), async (id: string) => (await db.select({ points: site.alertDropPoints }).from(site).where(eq(site.id, id)))[0].points];
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done" });
  const seen = await words(siteId);
  expect(seen).toContain(`${en.costs.threshold.label}: 20 pp`);
  expect(seen).not.toContain(en.costs.threshold.help);
  await expect(thresholdAction(siteId, 10)).rejects.toThrow("admins only");
  member.role = "admin";
  expect(await words(siteId)).toContain(en.costs.threshold.help);
  for (const wrong of [0, 101, 2.5, NaN, "10" as unknown as number]) expect(await thresholdAction(siteId, wrong), String(wrong)).toEqual({ ok: false, error: "threshold_out_of_range" });
  for (const nobody of ["x", randomUUID()]) expect(await thresholdAction(nobody, 10)).toEqual({ ok: false, error: "site_gone" });
  expect(await stored(siteId)).toBe(20);
  expect(await thresholdAction(siteId, 10)).toEqual({ ok: true });
  expect([await stored(siteId), await stored(other)]).toEqual([10, 20]);
});
