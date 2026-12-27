import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { bingPage, finding, page, run, runScore, site, task, taskDecision } from "@/platform/db/schema";
import { markCorrected } from "@/platform/db/corrected";
import { newSite } from "@/test/sites";
import { freshen, rescore, scoreStep } from "./steps";

const deps = { registerOf: async () => ({ isBuilt: false, findings: [] }) };
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function measured(kind: "trial" | "point_zero" | "cycle" = "point_zero") {
  const { id: siteId } = await newSite("example.com");
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind, status: "done" }).returning({ id: run.id });
  await db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code: "noindex", evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  return { siteId, runId };
}
const scores = (runId: string) => db.select().from(runScore).where(eq(runScore.runId, runId));
const tasks = (siteId: string) => db.select().from(task).where(eq(task.siteId, siteId));

describe("[F1.G] the score of a run and its tasks", () => {
  it("is counted once from what is stored, however often it is counted", async () => {
    const { siteId, runId } = await measured();
    await rescore(siteId, deps);
    await rescore(siteId, deps);
    expect(await scores(runId)).toMatchObject([{ version: 1, score: null }]);
    expect(await tasks(siteId)).toMatchObject([{ matter: "noindex", state: "open", goneAt: null }]);
  });

  it("takes a done task back when the matter is measured again after it", async () => {
    const { siteId } = await measured();
    await rescore(siteId, deps);
    await db.update(task).set({ state: "done", doneHow: "person", doneAt: new Date(Date.now() - 60_000) });
    await rescore(siteId, deps);
    const [work] = await tasks(siteId);
    expect(work.state).toBe("open");
    expect(await db.select().from(taskDecision).where(eq(taskDecision.taskId, work.id))).toMatchObject([{ kind: "reopened" }]);
  });

  it("leaves a dismissed task as it is", async () => {
    const { siteId } = await measured();
    await rescore(siteId, deps);
    await db.update(task).set({ state: "dismissed" });
    await rescore(siteId, deps);
    expect(await tasks(siteId)).toMatchObject([{ state: "dismissed" }]);
  });

  it("counts again before it is shown, and only after a correction", async () => {
    const { siteId, runId } = await measured();
    await freshen(siteId, deps);
    expect(await scores(runId)).toHaveLength(0);
    await markCorrected(siteId);
    await freshen(siteId, deps);
    expect(await scores(runId)).toHaveLength(1);
    expect(await db.select({ since: site.correctedAt }).from(site)).toEqual([{ since: null }]);
  });

  it.each(["trial", "point_zero", "cycle"] as const)("[E.3] is the last step of a %s, and only point zero makes tasks", async (kind) => {
    const { siteId, runId } = await measured(kind);
    const step = scoreStep([], deps);
    const store = await step.run("score", { siteId, runId, runStepId: runId, parameters: {}, signal: new AbortController().signal });
    await db.transaction(async (tx) => void (await store!(tx)));
    expect(await scores(runId)).toHaveLength(1);
    expect(await tasks(siteId)).toHaveLength(kind === "point_zero" ? 1 : 0);
    await rescore(siteId, deps);
    expect(await tasks(siteId)).toHaveLength(kind === "point_zero" ? 1 : 0);
  });

  it("after a cycle a correction counts both results again, and the tasks still follow point zero", async () => {
    const { siteId, runId } = await measured();
    await rescore(siteId, deps);
    const [cycle] = await db.insert(run).values({ siteId, kind: "cycle", status: "done", createdAt: new Date(Date.now() + 60_000) }).returning();
    await db.delete(finding);
    await rescore(siteId, deps);
    expect([(await scores(runId)).length, (await scores(cycle.id)).length]).toEqual([1, 1]);
    expect(await tasks(siteId)).toMatchObject([{ matter: "noindex", lastRunId: runId }]);
    await db.insert(finding).values({ siteId, runId: cycle.id, stage: 3, strength: "strong", receiver: "task", code: "sitemap_missing", evidence: "confirmed", tool: "read_website", measuredAt: new Date(), parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
    await rescore(siteId, deps);
    expect((await tasks(siteId)).map(({ matter }) => matter)).toEqual(["noindex"]);
  });

  it("[F9.5] a page Bing does not know or could not open is one task, which leaves once Bing has it, and never moves the score", async () => {
    const { siteId, runId } = await measured();
    await rescore(siteId, deps);
    const before = await scores(runId);
    const [offer, contact, silent] = await db.insert(page).values(["/oferta", "/kontakt", "/cennik"].map((address) => ({ siteId, address, studied: true }))).returning();
    const [at, proof] = [new Date(), crypto.randomUUID()];
    const say = async (pageId: string, day: string, said: Partial<typeof bingPage.$inferInsert>) => void (await db.insert(bingPage).values({ siteId, pageId, day, readAt: at, ...said }));
    await say(offer.id, "2026-12-20", {});
    await say(contact.id, "2026-12-20", { discovered: at, lastCrawl: at, status: 404 });
    const inBing = async () => (await tasks(siteId)).filter(({ matter }) => matter === "bing_page").sort((a, b) => a.place.localeCompare(b.place));
    const read = async () => {
      const store = await scoreStep([], deps).run("score", { siteId, runId: (await db.insert(run).values({ siteId, kind: "bing", status: "done" }).returning())[0].id, runStepId: proof, parameters: {}, signal: new AbortController().signal });
      await db.transaction(async (tx) => void (await store!(tx)));
    };
    await read();
    expect(await inBing()).toMatchObject([
      { place: "/kontakt", pageId: contact.id, stage: 1, goneAt: null, reasons: [{ code: "bing_page_refused", details: { answered: 404 }, tool: "bing_url_info" }] },
      { place: "/oferta", pageId: offer.id, reasons: [{ code: "bing_page_unknown" }] },
    ]);
    expect(silent.id).toBeTruthy();
    await say(offer.id, "2026-12-21", { discovered: at });
    await read();
    expect((await inBing()).map(({ place, goneAt }) => [place, goneAt === null])).toEqual([["/kontakt", true], ["/oferta", false]]);
    // Two weeks without a new reading, after a disconnect or a lost key: what Bing said then keeps nothing open.
    await db.update(bingPage).set({ readAt: new Date(at.getTime() - 15 * 86_400_000) }).where(eq(bingPage.siteId, siteId));
    await read();
    expect((await inBing()).map(({ goneAt }) => goneAt === null)).toEqual([false, false]);
    expect(await scores(runId)).toEqual(before);
  });
});
