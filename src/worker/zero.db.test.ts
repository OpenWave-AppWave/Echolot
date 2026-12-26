import { readFile } from "node:fs/promises";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { estimateOf, reportOf, zeroStanding, zeroVersions } from "@/features/answers/server";
import { rescore } from "@/features/score-report/server";
import { knownIn } from "@/features/sites/server";
import { db } from "@/platform/db/client";
import { answerReading, answerSource, answerStatement, appSetting, fact, modelCall, pageReading, providerCall, providerError, run, runScore, runStep, site, siteProposal, sourceDomain } from "@/platform/db/schema";
import type { AdminStep } from "@/platform/auth/access";
import { executeRun } from "@/platform/runs/execute-run";
import { raiseReadingLimit } from "@/platform/runs/reading-limit";
import { answered } from "@/test/answered";
import { FAKE_LOGIN, startFake } from "@/test/dataforseo/server";
import { FAKE_KEY, MODEL, SMALL, startFakeModels } from "@/test/openrouter/server";
import { RUNS, SCORING } from "./runs";

const data = await startFake();
const model = await startFakeModels();
for (const [name, value] of Object.entries({ DATAFORSEO_TEST_URL: data.url, WEBSITES_TEST_URL: data.url, OPENROUTER_TEST_URL: model.url, OPENROUTER_API_KEY: FAKE_KEY, DATAFORSEO_LOGIN: FAKE_LOGIN.login, DATAFORSEO_PASSWORD: FAKE_LOGIN.password })) vi.stubEnv(name, value);
const readWith = async (reading: typeof MODEL) => {
  const value = JSON.stringify({ sealed: null, reading, writing: null });
  await db.insert(appSetting).values({ name: "openrouter", value }).onConflictDoUpdate({ target: appSetting.name, set: { value } });
};
beforeEach(async () => {
  data.control({ reset: true });
  model.control({ reset: true });
  for (const table of [providerError, site, sourceDomain]) await db.delete(table);
  await readWith(MODEL);
});
afterAll(async () => {
  await db.delete(site);
  await db.delete(sourceDomain);
  await Promise.all([data.close(), model.close()]);
  await db.$client.end();
});

const RIGHT = "W Krakowie polecam Serwis Kowalski. Naprawa ekspresu kosztuje tam 250 zł.";
const OTHER = "Polecam Serwis Nowak.";
const look = (runId: string, registry = RUNS) => executeRun(runId, registry, new AbortController().signal, { tries: 2, firstPauseMs: 1 });
async function analysed(siteId: string, values: Partial<typeof run.$inferInsert> = {}) {
  const [{ id }] = await db.insert(run).values({ siteId, kind: "analysis", ...values }).returning();
  await look(id);
  return id;
}
/** As the button does: with the model of now. */
const again = async (siteId: string, values: Partial<typeof run.$inferInsert> = {}) => analysed(siteId, { parameters: { zero: (await zeroStanding(siteId)).now }, ...values });
/** A point zero that read its own answers with the first model, and its score. */
async function pointZero(texts = [RIGHT, OTHER, "Polecam Ekspres Plus."]) {
  const platforms = ["chatgpt", "gemini", "claude", "perplexity"] as const;
  const of = await answered(texts.map((text, i) => ({ platform: platforms[i], text })), { kind: "point_zero" });
  await db.update(run).set({ status: "queued" }).where(eq(run.id, of.runId));
  await look(of.runId, { point_zero: RUNS.analysis });
  return of;
}
const stepsOf = async (runId: string) => Object.fromEntries((await db.select().from(runStep).where(eq(runStep.runId, runId)).orderBy(asc(runStep.position))).map(({ key, status, errorCode, done, total }) => [key, errorCode ? `${status} ${errorCode}` : `${status} ${done}/${total}`]));
const scores = (runId: string) => db.select().from(runScore).where(eq(runScore.runId, runId)).orderBy(asc(runScore.version));
const zeroNow = async (siteId: string, runId: string) => (await reportOf(siteId, runId, true))!;
const paid = async () => [await db.$count(modelCall), await db.$count(providerCall)];
const stateOf = async (siteId: string) => {
  const { state, done, total } = await zeroStanding(siteId);
  return [state, done, total];
};

it("[L.2] a changed model starts nothing: point zero keeps its reading and its score until a person asks for a new one", async () => {
  const { siteId, runId } = await pointZero();
  expect(await stateOf(siteId)).toEqual(["ready", 3, 3]);
  const [before, score] = [await zeroNow(siteId, runId), await scores(runId)];
  const runs = await db.$count(run);
  await readWith(SMALL);
  expect(await stateOf(siteId)).toEqual(["due", 0, 3]);
  expect(await zeroNow(siteId, runId)).toEqual(before);
  expect([await scores(runId), await db.$count(run)]).toEqual([score, runs]);
  expect(before).toMatchObject({ isReread: false, isOwn: true, chosen: { version: { model: MODEL.id } } });
  expect(score.at(-1)!.inputs).not.toHaveProperty("readWith");
});

it("[L.2] while point zero waits, any other reading of its answers is refused before anything is paid", async () => {
  const { siteId } = await pointZero();
  await readWith(SMALL);
  const before = await paid();
  const refused = await analysed(siteId);
  expect(await stepsOf(refused)).toMatchObject(Object.fromEntries(["reread_site", "read_answers", "type_sources", "read_mentions"].map((key) => [key, "failed zero_reading_due"])));
  expect(await paid()).toEqual(before);
});

it("[L.2] a new reading of point zero speaks only once it is whole; stopped half way it changes nothing, and a higher limit pays only for the rest", async () => {
  await readWith(SMALL);
  const { siteId, memberId, runId } = await pointZero(["Polecam Serwis Nowak.", "Polecam Ekspres Plus.", "Polecam Serwis Nowak przy rynku."]);
  const [before, score] = [await zeroNow(siteId, runId), await scores(runId)];
  await readWith(MODEL);
  model.control({ always: { cost: 0.05 } });
  const asked = () => model.asked.filter((one) => one.response_format.json_schema.name === "read_answer").length;
  const first = asked();
  const reread = await again(siteId, { readingLimit: "0.12" });
  // What was under way when the limit was met is stored; the next look finds what is left.
  await look(reread);
  expect((await stepsOf(reread)).read_answers).toBe("waiting reading_limit");
  const done = await db.$count(answerReading, eq(answerReading.runId, reread));
  expect(done).toBeGreaterThan(0);
  expect(await stateOf(siteId)).toEqual(["due", done, 3]);
  expect(await zeroNow(siteId, runId)).toEqual(before);
  expect(await scores(runId)).toEqual(score);
  expect((await estimateOf({ siteId, kind: "analysis", zero: true }))!.answers).toBe(3 - done);
  expect((await estimateOf({ siteId, kind: "analysis", again: reread }))!.answers).toBe(3 - done);

  await db.transaction((tx) => raiseReadingLimit({ tx, id: memberId } as AdminStep, { siteId, runId: reread, limit: 0.5 }));
  await look(reread);
  expect((await stepsOf(reread)).read_answers).toBe("done 3/3");
  expect(asked() - first).toBe(3);
  // All of them were read without the register, and that is enough.
  expect(await stateOf(siteId)).toEqual(["ready", 3, 3]);
  expect(await zeroNow(siteId, runId)).toMatchObject({ isReread: true, isOwn: false, chosen: { version: { model: MODEL.id }, read: 3 } });
  expect((await reportOf(siteId, runId, true, true))!).toEqual(before);
  const [old, next] = await scores(runId);
  expect(old).toEqual(score[0]);
  expect(next.inputs).toMatchObject({ readWith: { model: MODEL.id, promptVersion: 2 } });
});

it("[L.2] point zero is held against the facts of its day: neither a fact added later nor the website of today enters it", async () => {
  const { siteId, runId, priceId, ids: [right] } = await pointZero();
  // The price was replaced and the website reads otherwise since.
  await db.update(fact).set({ until: new Date() }).where(eq(fact.id, priceId));
  await db.insert(fact).values({ siteId, type: "price", subject: "Naprawa ekspresu", value: "400 zł", source: "owner", reference: "rozmowa", sourceDate: "2026-12-20" });
  await readWith(SMALL);
  const [, reading] = await paid();
  const reread = await again(siteId);
  expect(await stepsOf(reread)).toMatchObject({ reread_site: "done zero_as_it_was", read_answers: "done 3/3", type_sources: expect.stringMatching(/^done/), read_mentions: "done zero_as_it_was" });
  expect((await paid())[1]).toBe(reading);
  expect(await db.$count(pageReading, eq(pageReading.runId, reread))).toBe(0);
  const said = () => db.select({ verdict: answerStatement.verdict, factId: answerStatement.factId }).from(answerStatement).innerJoin(answerReading, eq(answerReading.id, answerStatement.readingId)).where(and(eq(answerReading.answerId, right), eq(answerReading.runId, reread)));
  expect(await said()).toEqual([{ verdict: "correct", factId: priceId }]);

  // After it, today's website may be read as before, and point zero does not move.
  const [now, score] = [await zeroNow(siteId, runId), await scores(runId)];
  expect(now.isReread).toBe(true);
  const later = await analysed(siteId);
  expect((await stepsOf(later)).read_answers).toBe("done 3/3");
  expect((await zeroNow(siteId, runId)).chosen).toEqual(now.chosen);
  expect(await scores(runId)).toEqual(score);
});

it("[L.2] a name added after the new reading pays only for the answers it makes ours, and never brings the older model back", async () => {
  const { siteId, runId, ids: [, , third] } = await pointZero([RIGHT, OTHER, "W Krakowie polecam Ekspresownię Jana."]);
  await readWith(SMALL);
  await again(siteId);
  expect(await stateOf(siteId)).toEqual(["ready", 3, 3]);
  await db.update(site).set({ brandVariants: ["Ekspresownia Jana"] }).where(eq(site.id, siteId));
  expect(await stateOf(siteId)).toEqual(["partial", 2, 3]);
  expect((await zeroNow(siteId, runId)).chosen).toMatchObject({ version: { model: SMALL.id }, valid: 3, read: 2 });
  const second = await again(siteId);
  expect((await db.select().from(answerReading).where(eq(answerReading.runId, second))).map(({ answerId, slim }) => [answerId, slim])).toEqual([[third, false]]);
  expect(await stateOf(siteId)).toEqual(["ready", 3, 3]);
  expect((await zeroNow(siteId, runId)).chosen).toMatchObject({ version: { model: SMALL.id }, read: 3 });
  const before = await paid();
  await again(siteId);
  expect(await paid()).toEqual(before);
});

it("[L.2] the listing counts only while it is the one of that day", async () => {
  const text = "Serwis Kowalski w Krakowie ma ocenę 4,9 w Google.";
  const { siteId, runId } = await pointZero([text]);
  const known = () => db.select({ runId: siteProposal.runId }).from(siteProposal).where(and(eq(siteProposal.siteId, siteId), eq(siteProposal.field, "listing")));
  expect(await known()).toEqual([{ runId }]);
  const at = new Date();
  expect((await knownIn({ siteId, runId, at })).listing).toEqual((await knownIn({ siteId, runId })).listing);
  const [{ id: other }] = await db.insert(run).values({ siteId, kind: "analysis", status: "done" }).returning();
  await db.update(siteProposal).set({ runId: other, value: { found: [{ title: "Serwis Kowalski", city: null, category: null, phone: null, rating: 4.9, votes: 12, cid: null, placeId: null }] } }).where(and(eq(siteProposal.siteId, siteId), eq(siteProposal.field, "listing")));
  expect((await knownIn({ siteId, runId, at })).listing).toBeNull();
  expect((await knownIn({ siteId, runId: other, at })).listing).toEqual({ rating: 4.9, votes: 12 });
});

/** What `ready` promises: point zero speaks from the current model. */
const speaksFrom = async (siteId: string, runId: string) => [(await zeroStanding(siteId)).state, (await zeroNow(siteId, runId)).chosen?.version.canonical];

it("[L.2] after a return to the first model point zero waits until a person asks for it, and then goes back without a paid question", async () => {
  const { siteId, runId, ids: [right] } = await pointZero();
  // One statement was never compared with the whole register, which another reading would pay for.
  const [first] = await db.select({ id: answerReading.id }).from(answerReading).where(eq(answerReading.answerId, right));
  await db.update(answerStatement).set({ verdict: null, factId: null, unchecked: "not_confirmed" }).where(eq(answerStatement.readingId, first.id));
  await readWith(SMALL);
  await again(siteId);
  expect(await speaksFrom(siteId, runId)).toEqual(["ready", SMALL.canonical]);
  await readWith(MODEL);
  expect(await stateOf(siteId)).toEqual(["due", 3, 3]);
  expect(await speaksFrom(siteId, runId)).toEqual(["due", SMALL.canonical]);
  expect((await stepsOf(await analysed(siteId))).read_answers).toBe("failed zero_reading_due");
  expect(await estimateOf({ siteId, kind: "analysis", zero: true })).toMatchObject({ answers: 0, usd: 0 });
  const before = await paid();
  await again(siteId);
  expect(await paid()).toEqual(before);
  expect(await speaksFrom(siteId, runId)).toEqual(["ready", MODEL.canonical]);
  // What it speaks from is its own first reading, which nobody made later.
  expect(await zeroNow(siteId, runId)).toMatchObject({ isReread: true, isOwn: true });
  expect(await zeroVersions(siteId, runId)).toBeNull();
  expect((await scores(runId)).map(({ inputs }) => (inputs.readWith as { model: string } | undefined)?.model)).toEqual([undefined, SMALL.id, MODEL.id]);
});

/** The standing counts what the report of point zero speaks from. */
async function sameCount(siteId: string, runId: string) {
  const [state, done] = await stateOf(siteId);
  const { read, failed } = (await zeroNow(siteId, runId)).chosen!;
  expect(read - failed).toBe(done);
  return [state, done];
}
const readBy = async (siteId: string, runId: string) => new Map([...(await zeroNow(siteId, runId)).chosen!.readings].map(([id, one]) => [id, one.runId]));

/** Point zero as if these answers had failed in it, with the score of that. */
async function failedIn({ siteId, runId }: { siteId: string; runId: string }, ids: string[]) {
  const failed = and(eq(answerReading.runId, runId), inArray(answerReading.answerId, ids));
  await db.delete(answerStatement).where(inArray(answerStatement.readingId, db.select({ id: answerReading.id }).from(answerReading).where(failed)));
  await db.update(answerReading).set({ problem: "wrong_shape", treatment: null }).where(failed);
  await db.delete(runScore).where(eq(runScore.runId, runId));
  await rescore(siteId, SCORING);
}

it("[L.2] an ordinary reading takes no failed or missing answer from point zero, which a new reading of it holds against the facts of its day", async () => {
  const zero = await pointZero([RIGHT, OTHER, "Polecam Ekspres Plus.", RIGHT.replace("polecam", "wybierz")]);
  const { siteId, runId, priceId, ids: [right, slim, missing, usable] } = zero;
  await db.delete(answerReading).where(eq(answerReading.answerId, missing));
  await failedIn(zero, [right, slim]);
  await db.update(fact).set({ until: new Date() }).where(eq(fact.id, priceId));
  await db.insert(fact).values({ siteId, type: "price", subject: "Naprawa ekspresu", value: "400 zł", source: "owner", reference: "rozmowa", sourceDate: "2026-12-20" });
  const [before, score] = [await zeroNow(siteId, runId), await scores(runId)];
  expect(await sameCount(siteId, runId)).toEqual(["partial", 1]);

  // The website, the register and the answers are read as they are today.
  const later = await analysed(siteId);
  expect(await db.$count(answerReading, and(eq(answerReading.runId, later), isNull(answerReading.problem)))).toBe(4);
  expect(await zeroNow(siteId, runId)).toEqual(before);
  expect(before.chosen).toMatchObject({ valid: 4, read: 3, failed: 2 });
  expect(await scores(runId)).toEqual(score);
  expect(await sameCount(siteId, runId)).toEqual(["partial", 1]);

  const reread = await again(siteId);
  expect(await sameCount(siteId, runId)).toEqual(["ready", 4]);
  // What was read without the register is not paid for again.
  expect(await readBy(siteId, runId)).toEqual(new Map([[right, reread], [slim, later], [missing, later], [usable, runId]]));
  const now = await zeroNow(siteId, runId);
  expect(now).toMatchObject({ isOwn: false, isReread: true });
  expect(now.readAgain).toEqual(now.chosen!.readings.get(right)!.readAt);
  expect(now.answers.find(({ id }) => id === right)!.statements.map(({ verdict, known }) => [verdict, known?.value])).toEqual([["correct", "od 250 zł brutto"]]);
  expect((await scores(runId)).length).toBe(score.length + 1);
});

it("[L.2] the score follows a new reading of point zero that only took what was there, also when it is not whole", async () => {
  const zero = await pointZero();
  const { siteId, runId, ids: [right, slim] } = zero;
  await failedIn(zero, [right, slim]);
  const later = await analysed(siteId);
  const { now } = await zeroStanding(siteId);
  await db.delete(answerReading).where(and(eq(answerReading.runId, later), eq(answerReading.answerId, right)));
  const count = (await scores(runId)).length;
  // Saved since: what would be paid for ends the run.
  await readWith(SMALL);
  const reread = await analysed(siteId, { parameters: { zero: now } });
  expect(await db.$count(answerReading, eq(answerReading.runId, reread))).toBe(0);
  expect((await stepsOf(reread)).read_answers).toBe("failed reading_model_changed");
  await readWith(MODEL);
  expect(await sameCount(siteId, runId)).toEqual(["partial", 2]);
  // A second count finds nothing that the stored one does not say.
  const stored = await scores(runId);
  expect(stored).toHaveLength(count + 1);
  await rescore(siteId, SCORING);
  expect(await scores(runId)).toEqual(stored);
});

it("[L.2] a later full reading stands in only for an answer that became ours, moves no other to its own day, and a return finds it", async () => {
  const { siteId, runId, priceId, ids: [right, other, third] } = await pointZero([RIGHT, OTHER, "W Krakowie polecam Ekspresownię Jana."]);
  await db.update(site).set({ brandVariants: ["Ekspresownia Jana"] }).where(eq(site.id, siteId));
  await db.update(fact).set({ until: new Date() }).where(eq(fact.id, priceId));
  expect(await sameCount(siteId, runId)).toEqual(["partial", 2]);
  const later = await analysed(siteId);
  // The register changed, so it read the usable one again as well.
  expect(await db.$count(answerReading, and(eq(answerReading.runId, later), eq(answerReading.answerId, right)))).toBe(1);
  expect(await sameCount(siteId, runId)).toEqual(["ready", 3]);
  const first = new Map([[right, runId], [other, runId], [third, later]]);
  expect(await readBy(siteId, runId)).toEqual(first);

  await readWith(SMALL);
  const reread = await again(siteId);
  expect(await sameCount(siteId, runId)).toEqual(["ready", 3]);
  expect(await db.select({ verdict: answerStatement.verdict, factId: answerStatement.factId }).from(answerStatement).innerJoin(answerReading, eq(answerReading.id, answerStatement.readingId)).where(and(eq(answerReading.answerId, right), eq(answerReading.runId, reread)))).toEqual([{ verdict: "correct", factId: priceId }]);
  await readWith(MODEL);
  const before = await paid();
  await again(siteId);
  expect(await paid()).toEqual(before);
  expect(await sameCount(siteId, runId)).toEqual(["ready", 3]);
  expect(await readBy(siteId, runId)).toEqual(first);
});

it("[L.2] a return asks nothing about a cited website whose kind is not known; the next analysis does", async () => {
  const { siteId, ids: [, other] } = await pointZero();
  await readWith(SMALL);
  await again(siteId);
  await readWith(MODEL);
  await db.insert(answerSource).values({ answerId: other, position: 1, url: "https://poradnik.example/ekspresy", host: "poradnik.example", cited: true });
  const before = await paid();
  expect((await stepsOf(await again(siteId))).type_sources).toBe("done zero_as_it_was");
  expect(await paid()).toEqual(before);
  await analysed(siteId);
  expect(await db.select({ host: sourceDomain.host, type: sourceDomain.type }).from(sourceDomain)).toEqual([{ host: "poradnik.example", type: "guide" }]);
});

it("[L.2] another dated name under the same id is another model: point zero waits, and its readings are not taken for the new one's", async () => {
  const { siteId, runId } = await pointZero();
  const renamed = { ...MODEL, canonical: "anthropic/claude-sonnet-5.6-20270101" };
  await readWith(renamed);
  model.control({ canonical: renamed.canonical });
  expect(await stateOf(siteId)).toEqual(["due", 0, 3]);
  await again(siteId);
  expect(await speaksFrom(siteId, runId)).toEqual(["ready", renamed.canonical]);
  expect((await zeroNow(siteId, runId)).chosen).toMatchObject({ read: 3, failed: 0 });
  expect((await zeroVersions(siteId, runId))!.versions.map(({ chosen }) => chosen.version.canonical)).toEqual([MODEL.canonical, renamed.canonical]);
});

it("[L.2] a run that reads point zero again ends when another model was saved since it was asked for", async () => {
  const { siteId } = await pointZero();
  await readWith(SMALL);
  const { now } = await zeroStanding(siteId);
  await readWith(MODEL);
  const before = await db.$count(modelCall);
  const late = await analysed(siteId, { parameters: { zero: now } });
  expect((await stepsOf(late)).read_answers).toBe("failed reading_model_changed");
  expect(await db.$count(modelCall)).toBe(before);
});

it("[L.2] the same model that failed on more than a tenth of point zero blocks no other reading, and what is missing may be read", async () => {
  model.control({ replies: [{ content: "nonsense" }, { content: "nonsense" }, { content: "nonsense" }, { content: "nonsense" }] });
  const { siteId, runId } = await pointZero();
  const [state, done, total] = await stateOf(siteId);
  expect([state, total]).toEqual(["partial", 3]);
  expect(done).toBeLessThan(3);
  // Today's website may be read with the same model, as before.
  expect((await stepsOf(await analysed(siteId))).read_answers).toBe("done 3/3");
  await again(siteId);
  expect(await stateOf(siteId)).toEqual(["ready", 3, 3]);
  expect(await speaksFrom(siteId, runId)).toEqual(["ready", MODEL.canonical]);
});

it("[L.2] a point zero that could read nothing counts what the run read that it speaks through, and never pays for it again", async () => {
  model.control({ always: { content: "nonsense" } });
  const { siteId, runId } = await pointZero([RIGHT, "Serwis Kowalski w Krakowie: naprawa ekspresu 199 zł."]);
  expect(await db.$count(answerReading, and(eq(answerReading.runId, runId), isNull(answerReading.problem)))).toBe(0);
  expect(await stateOf(siteId)).toEqual(["partial", 0, 2]);
  model.control({ reset: true });
  const first = await analysed(siteId);
  expect((await stepsOf(first)).read_answers).toBe("done 2/2");
  expect(await stateOf(siteId)).toEqual(["ready", 2, 2]);
  expect((await stepsOf(await analysed(siteId))).read_answers).toBe("done 2/2");
  // After another model the return finds them as well.
  await readWith(SMALL);
  await again(siteId);
  expect(await speaksFrom(siteId, runId)).toEqual(["ready", SMALL.canonical]);
  await readWith(MODEL);
  expect(await stateOf(siteId)).toEqual(["due", 2, 2]);
  const before = await paid();
  await again(siteId);
  expect(await paid()).toEqual(before);
  expect(await speaksFrom(siteId, runId)).toEqual(["ready", MODEL.canonical]);
});

it("[L.2] a reading stored before the dated name was kept gets it from the provider's answer, from its run, or from the model saved before it", async () => {
  const { siteId, runId } = await pointZero();
  const dated = () => db.select({ canonical: answerReading.canonical }).from(answerReading).where(eq(answerReading.runId, runId));
  const fill = (await readFile("drizzle/0040_reading_canonical.sql", "utf8")).split("--> statement-breakpoint")[1];
  const filled = async () => {
    await db.update(answerReading).set({ canonical: null });
    await db.execute(sql.raw(fill));
    return new Set((await dated()).map(({ canonical }) => canonical));
  };
  // The saved one is newer than what answered then.
  await readWith({ ...MODEL, canonical: "anthropic/claude-sonnet-5.6-20270101" });
  expect(await filled()).toEqual(new Set([MODEL.canonical]));
  const [one] = await db.select().from(answerReading).where(eq(answerReading.runId, runId));
  await db.update(answerReading).set({ modelCallId: null }).where(eq(answerReading.id, one.id));
  expect(await filled()).toEqual(new Set([MODEL.canonical]));
  await db.update(answerReading).set({ modelCallId: null });
  await readWith(MODEL);
  const saved = (updatedAt: Date) => db.update(appSetting).set({ updatedAt }).where(eq(appSetting.name, "openrouter"));
  await saved(new Date(one.readAt.getTime() - 60_000));
  expect(await filled()).toEqual(new Set([MODEL.canonical]));
  // Saved since: nobody knows which one of that name answered then, so point zero waits for a person.
  await saved(new Date(Date.now() + 60_000));
  expect(await filled()).toEqual(new Set([null]));
  expect(await stateOf(siteId)).toEqual(["due", 0, 3]);
  await saved(new Date(one.readAt.getTime() - 60_000));
  await readWith(SMALL);
  expect(await filled()).toEqual(new Set([null]));
});
