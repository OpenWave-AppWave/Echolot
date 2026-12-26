import { gzipSync } from "node:zlib";
import { asc, desc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readAgain } from "@/features/site-audit/server";
import { db } from "@/platform/db/client";
import { finding, modelCall, providerCall, rawResponse, run, runScore, site, siteProbe, task, taskDecision, type TaskReason, topic } from "@/platform/db/schema";
import { newMember, newSite } from "@/test/sites";
import { freshen, recountOld, rescore } from "./steps";
import { scoring } from "./store";

const deps = { registerOf: async () => ({ isBuilt: false, findings: [] }) };
beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

const at = new Date(Date.now() - 86_400_000);
const reason = (code: string, stage: number, details: Record<string, unknown> = {}): TaskReason => ({ code, stage, details, evidence: "confirmed", tool: "read_website", measuredAt: at.toISOString(), rawResponseId: null });
const found = (url: string) => ({ rank: 1, url, host: new URL(url).host, title: "Inna firma", text: null });

/** A point zero as the rules of version 2 left it. `others`: what Google showed for the name; none: it answered nothing. */
async function counted(host: string, others: ReturnType<typeof found>[]) {
  const by = await newMember();
  const { id: siteId } = await newSite(host, { brand: "Ogrody Lipa", confirmedAt: at, confirmedBy: by, businessType: "national_service", services: ["Naprawa"], locationCode: 2616 });
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", createdAt: at, finishedAt: at }).returning();
  const raw = async () => (await db.insert(rawResponse).values({ siteId, body: gzipSync("{}"), bytes: 2 }).returning())[0].id;
  for (const [address, organic] of [["site", []], ["brand", others], ["brand_service", others]] as const)
    await db.insert(siteProbe).values({ siteId, runId, kind: "google", address, at, rawResponseId: await raw(), facts: { state: organic.length ? "found" : "empty", organic, total: organic.length || null, overview: false, sources: [], maps: [], panel: [], questions: [] } });
  await db.insert(siteProbe).values({ siteId, runId, kind: "content", address: "files", at, facts: { files: [], documents: [] } });
  const stored = { siteId, runId, strength: "strong" as const, receiver: "task" as const, evidence: "confirmed" as const, tool: "read_website", measuredAt: at, parameters: {}, rawResponseId: await raw() };
  await db.insert(finding).values([{ ...stored, stage: 1, code: "google_missing", details: {} }, { ...stored, stage: 4, code: "price_in_data", details: { prices: ["/: Naprawa: 2000 PLN / 2 - 15 PLN"], services: ["Naprawa"], at: ["/"], routes: ["/"] } }]);
  await db.insert(runScore).values({ siteId, runId, version: 1, rulesVersion: 2, score: 40, stages: [], gate: [], inputs: {} });
  return { siteId, runId, by };
}
const work = async (siteId: string, matter: string, reasons: TaskReason[], more: Partial<typeof task.$inferInsert> = {}) =>
  (await db.insert(task).values({ siteId, matter, place: "", stage: 1, strength: "strong", impact: 3, effort: "s", owner: "us", area: "technical", phase: "F8", isGuess: false, reasons, ...more }).returning())[0].id;
const missing = (siteId: string) => work(siteId, "google_missing", [reason("google_missing", 1)]);
const taskNow = async (id: string) => (await db.select().from(task).where(eq(task.id, id)))[0];
const historyOf = async (id: string) => (await db.select().from(taskDecision).where(eq(taskDecision.taskId, id)).orderBy(asc(taskDecision.at))).map(({ kind, by }) => [kind, by]);
const all = async () => [
  await db.select().from(task).orderBy(asc(task.id)), await db.select().from(taskDecision).orderBy(asc(taskDecision.id)),
  await db.select().from(runScore).orderBy(asc(runScore.id)), await db.select().from(siteProbe).orderBy(asc(siteProbe.id)),
  (await db.select().from(finding)).map(({ code, details }) => `${code} ${JSON.stringify(details)}`).sort(),
];
const paid = async () => [await db.$count(providerCall), await db.$count(modelCall)];
const stored = () => db.select().from(rawResponse).orderBy(asc(rawResponse.id));

describe("[U.2] results counted again after the upgrade", () => {
  it("withdraws what rested on a wrong reading, asks nobody, and changes nothing the second time", async () => {
    const { siteId, runId, by } = await counted("example.com", []);
    const google = await missing(siteId);
    const price = await work(siteId, "price_truth", [reason("price_in_data", 4, { prices: ["/: Naprawa: 2000 PLN / 2 - 15 PLN"], routes: ["/"] })], { place: "Naprawa", stage: 4, state: "accepted" });
    await db.insert(taskDecision).values({ taskId: price, kind: "accepted", by, at });
    const [{ id: topicId }] = await db.insert(topic).values({ siteId, question: "Jaka będzie pogoda?", key: "pogoda", subject: "other", source: "phrase", sourceText: "x", scope: "off_topic" }).returning();
    const aside = await work(siteId, "answer_question", [reason("question_unanswered", 5)], { place: topicId, topicId, stage: 5 });
    const done = await work(siteId, "noindex", [reason("noindex", 3)], { state: "done", doneHow: "person", doneAt: new Date() });
    const dismissed = await work(siteId, "title", [reason("google_missing", 1)], { state: "dismissed" });
    const [closed, calls, raws] = [[await taskNow(done), await taskNow(dismissed)], await paid(), await stored()];

    await recountOld(deps);

    for (const id of [google, price, aside]) expect((await taskNow(id)).goneAt).toBeInstanceOf(Date);
    expect((await taskNow(price)).state).toBe("accepted");
    expect(await historyOf(google)).toEqual([["withdrawn", null]]);
    expect(await historyOf(price)).toEqual([["accepted", by], ["withdrawn", null]]);
    expect(await historyOf(aside)).toEqual([["withdrawn", null]]);
    expect([await taskNow(done), await taskNow(dismissed)]).toEqual(closed);
    expect((await db.select().from(runScore).where(eq(runScore.runId, runId)).orderBy(desc(runScore.version)))[0]).toMatchObject({ version: 2, rulesVersion: 3 });
    expect((await db.select({ code: finding.code }).from(finding)).map(({ code }) => code)).not.toContain("google_missing");
    expect(await paid()).toEqual(calls);
    expect(await stored()).toEqual(raws);

    const after = await all();
    await recountOld(deps);
    expect(await all()).toEqual(after);
  });

  it("keeps the task of a website Google really does not know", async () => {
    const { siteId } = await counted("example.com", [found("https://inna.example/")]);
    const google = await missing(siteId);
    await recountOld(deps);
    expect(await taskNow(google)).toMatchObject({ goneAt: null, state: "open" });
    expect(await historyOf(google)).toEqual([]);
  });

  it("ends the same when it broke off after reading, or a correction of a member counts first", async () => {
    const broken = await counted("example.com", []);
    const first = await missing(broken.siteId);
    await readAgain(broken.siteId, broken.runId);
    await recountOld(deps);
    const corrected = await counted("example.pl", []);
    const second = await missing(corrected.siteId);
    await rescore(corrected.siteId, deps);
    for (const id of [first, second]) expect(await historyOf(id)).toEqual([["withdrawn", null]]);
    expect(await db.$count(finding, eq(finding.code, "google_missing"))).toBe(0);
  });

  it("is not stopped by a reading that holds the run and then writes a finding, as another process does", async () => {
    const { siteId, runId } = await counted("example.com", []);
    const store = (await scoring(siteId, runId, deps))!;
    let scored: Promise<void> | undefined;
    await db.transaction(async (tx) => {
      await tx.select({ id: run.id }).from(run).where(eq(run.id, runId)).for("no key update");
      scored = db.transaction(store);
      // By now the count holds the site and waits for the run.
      await new Promise((done) => setTimeout(done, 500));
      await tx.insert(finding).values({ siteId, runId, stage: 1, code: "google_missing", strength: "strong", receiver: "task", evidence: "confirmed", tool: "read_website", measuredAt: at, parameters: {}, rawResponseId: (await tx.select().from(rawResponse).limit(1))[0].id, details: {} });
    });
    await scored;
    expect(await db.$count(runScore, eq(runScore.runId, runId))).toBe(2);
  });

  it("reads a run that went on through the upgrade again before it is first counted", async () => {
    const { siteId, runId } = await counted("example.com", []);
    await db.delete(runScore);
    // As older code stored a page: it says nothing of how its prices were read.
    await db.insert(siteProbe).values({ siteId, runId, kind: "content", address: "/", at, facts: { reading: { words: 0 } } });
    await rescore(siteId, deps);
    // The findings were judged anew from what the run stored.
    expect((await db.select({ code: finding.code }).from(finding)).map(({ code }) => code)).not.toContain("google_missing");
  });

  it("shows the stored result when counting it again fails, and tries at the next view", async () => {
    const { siteId } = await counted("example.com", []);
    await db.update(site).set({ correctedAt: at }).where(eq(site.id, siteId));
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await freshen(siteId, { registerOf: async () => Promise.reject(new Error("a stored sentence")) });
    expect(said.mock.calls.flat().join()).toContain("Error");
    expect(said.mock.calls.flat().join()).not.toContain("a stored sentence");
    expect((await db.select().from(site).where(eq(site.id, siteId)))[0].correctedAt).toEqual(at);
    expect(await db.$count(runScore)).toBe(1);
    said.mockRestore();
  });

  it("a withdrawn task that is measured again returns with its history", async () => {
    const { siteId, runId } = await counted("example.com", []);
    const google = await missing(siteId);
    await recountOld(deps);
    const others = [found("https://inna.example/")];
    for (const address of ["brand", "brand_service"]) {
      const [row] = await db.insert(rawResponse).values({ siteId, body: gzipSync("{}"), bytes: 2 }).returning();
      await db.update(siteProbe).set({ rawResponseId: row.id, facts: { state: "found", organic: others, total: 1 } }).where(eq(siteProbe.address, address));
    }
    await readAgain(siteId, runId);
    await rescore(siteId, deps);
    expect(await taskNow(google)).toMatchObject({ goneAt: null });
    expect(await historyOf(google)).toEqual([["withdrawn", null]]);
  });
});
