import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/platform/db/client";
import { bingPage, bingSource, bingTitle, finding, page, run, runScore, site, siteProbe, task, taskDecision } from "@/platform/db/schema";
import { markCorrected } from "@/platform/db/corrected";
import { newMember, newSite } from "@/test/sites";
import { decide } from "./decide";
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

  it.each(["trial", "point_zero", "cycle"] as const)("[E.3] is the last step of a %s, and point zero and a cycle make tasks", async (kind) => {
    const { siteId, runId } = await measured(kind);
    const step = scoreStep([], deps);
    const store = await step.run("score", { siteId, runId, runStepId: runId, parameters: {}, signal: new AbortController().signal });
    await db.transaction(async (tx) => void (await store!(tx)));
    expect(await scores(runId)).toHaveLength(1);
    expect(await tasks(siteId)).toHaveLength(kind === "trial" ? 0 : 1);
    await rescore(siteId, deps);
    expect(await tasks(siteId)).toHaveLength(kind === "trial" ? 0 : 1);
  });

  /** A flaw that a run found a moment after it began. */
  const flaw = (siteId: string, runId: string, code: string, at = new Date()) => db.insert(finding).values({ siteId, runId, stage: 3, strength: "strong", receiver: "task", code, evidence: "confirmed", tool: "read_website", measuredAt: at, parameters: {}, rawResponseId: crypto.randomUUID(), details: {} });
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const repeated = async (siteId: string, minutes: number, status: "done" | "running" | "failed" = "done") => (await db.insert(run).values({ siteId, kind: "cycle", status, createdAt: later(minutes) }).returning())[0].id;

  it("[D.5] a cycle brings the queue up to date with all reasons: a new matter comes, one seen again takes its new reasons, and what nobody looked at stays", async () => {
    const { siteId, runId } = await measured();
    await flaw(siteId, runId, "sitemap_missing");
    await rescore(siteId, deps);
    const cycle = await repeated(siteId, 1);
    await flaw(siteId, cycle, "noindex", later(2));
    await flaw(siteId, cycle, "canonical_differs", later(2));
    await rescore(siteId, deps);
    expect([(await scores(runId)).length, (await scores(cycle)).length]).toEqual([1, 1]);
    const [canonical, index, sitemap] = (await tasks(siteId)).sort((a, b) => a.matter.localeCompare(b.matter));
    expect(canonical).toMatchObject({ lastRunId: cycle, state: "open", reasons: [{ code: "canonical_differs" }] });
    expect(index).toMatchObject({ matter: "noindex", lastRunId: cycle, goneAt: null });
    expect(new Date(index.reasons[0].measuredAt).getTime()).toBeGreaterThan(later(1).getTime());
    expect(sitemap).toMatchObject({ lastRunId: runId, state: "open", goneAt: null });
  });

  it("[R.8] a matter that was done and is still seen by a cycle comes back, a dismissed one does not, and who decided what and when stays", async () => {
    const { siteId, runId } = await measured();
    await flaw(siteId, runId, "sitemap_missing");
    await rescore(siteId, deps);
    const by = await newMember();
    const [index, sitemap] = (await tasks(siteId)).sort((a, b) => a.matter.localeCompare(b.matter));
    await db.update(task).set({ state: "done", doneHow: "person", doneAt: new Date() }).where(eq(task.id, index.id));
    await db.insert(taskDecision).values({ taskId: index.id, kind: "done", by });
    expect(await decide(siteId, by, { what: "dismissed", reason: "an archive", taskId: sitemap.id, seen: null })).toEqual({ ok: true });
    const kept = await db.select().from(taskDecision).orderBy(taskDecision.at);
    const cycle = await repeated(siteId, 1);
    for (const code of ["noindex", "sitemap_missing"]) await flaw(siteId, cycle, code, later(2));
    await rescore(siteId, deps);
    expect((await tasks(siteId)).sort((a, b) => a.matter.localeCompare(b.matter)).map(({ state, doneAt }) => [state, doneAt])).toEqual([["open", null], ["dismissed", null]]);
    const all = await db.select().from(taskDecision).orderBy(taskDecision.at);
    expect(all).toEqual([...kept, expect.objectContaining({ taskId: index.id, kind: "reopened", by: null })]);
    expect(kept).toMatchObject([{ kind: "done", by, at: expect.any(Date) }, { kind: "dismissed", by, reason: "an archive", at: expect.any(Date) }]);
  });

  it("a cycle that still runs or failed takes the tasks from no measurement before it", async () => {
    const { siteId, runId } = await measured();
    await repeated(siteId, 1, "failed");
    await repeated(siteId, 2, "running");
    await rescore(siteId, deps);
    expect(await tasks(siteId)).toMatchObject([{ matter: "noindex", lastRunId: runId }]);
  });

  it("[F8.G] the gate on Bing is judged for a cycle as it found it, and point zero keeps its own", async () => {
    const { siteId, runId } = await measured();
    const by = await newMember();
    await db.update(site).set({ confirmedAt: new Date(), confirmedBy: by }).where(eq(site.id, siteId));
    const [{ id: pageId }] = await db.insert(page).values({ siteId, address: "/oferta", kind: "offer", studied: true }).returning();
    await db.insert(bingSource).values({ siteId, siteUrl: "https://example.com/", sealedKey: "sealed", confirmedAt: later(-60) });
    await db.update(run).set({ createdAt: later(-40), finishedAt: later(-30) }).where(eq(run.id, runId));
    // Between the two a person copied from Bing the title that the page has today.
    await db.insert(bingTitle).values({ siteId, pageId, by, said: "Cennik 2026", today: "Cennik 2026", at: later(-20) });
    const cycle = await repeated(siteId, -10);
    await db.update(run).set({ finishedAt: later(-5) }).where(eq(run.id, cycle));
    for (const id of [runId, cycle]) await db.insert(siteProbe).values({ siteId, runId: id, kind: "google", address: "brand", facts: { organic: [] }, at: later(-35) });
    await rescore(siteId, deps);
    const unread = async (id: string) => (await scores(id))[0].inputs.notChecked as string[];
    expect(await unread(runId)).toContain("bing_current");
    expect(await unread(cycle)).not.toContain("bing_current");
    expect((await scores(cycle))[0].gate).toEqual(expect.arrayContaining(["facts"]));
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
