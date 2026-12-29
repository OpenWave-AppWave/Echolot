import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { db } from "@/platform/db/client";
import { answer, answerReading, answerRuling, answerSource, answerStatement, fact, firm, mentionData, pageReading, question, questionSet, run, runPlatform, site, siteLookalike, statementDecision } from "@/platform/db/schema";
import { asked, newMember, newSite } from "@/test/sites";
import { compare } from "./compare";
import { answersVersion, READ, TOLD_BY_ANSWER } from "./data-version";
import { reportOf } from "./judged";

beforeEach(async () => void (await db.delete(site)));
afterAll(async () => {
  await db.delete(site);
  await db.$client.end();
});

async function measured(host = "kowalski.example") {
  const by = await newMember();
  const { id: siteId } = await newSite(host, { brand: "Serwis Kowalski", city: "Kraków", services: ["Naprawa ekspresu"], confirmedAt: new Date(), confirmedBy: by });
  const [{ id: setId }] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [{ id: questionId }] = await db.insert(question).values({ ...(await asked(siteId, setId, 1, "Kto naprawi ekspres w Krakowie?")), basket: "buying" }).returning();
  await db.update(questionSet).set({ approvedAt: new Date(), approvedBy: by }).where(eq(questionSet.id, setId));
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "point_zero", status: "done", questionSetId: setId }).returning();
  await db.insert(runPlatform).values({ runId, platform: "chatgpt", state: "ready", model: "example/asked", language: "pl" });
  const [{ id: answerId }] = await db.insert(answer).values({ siteId, runId, questionId, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "W Krakowie polecam Serwis Kowalski.", language: "pl", answeredAt: new Date() }).returning();
  await db.insert(answerSource).values({ answerId, position: 1, url: "https://poradnik.example/", host: "poradnik.example", cited: true });
  const [{ id: readingId }] = await db.insert(answerReading).values({ siteId, answerId, runId, model: "example/reader", promptVersion: 1, madeWith: "one", treatment: "described", recommended: [] }).returning();
  await db.insert(answerStatement).values({ readingId, position: 1, type: "price", priceOf: "firm", quote: "za 90 zł", value: "90 zł", verdict: "stale" });
  return { siteId, runId, answerId, readingId, by };
}

it("every table that a report or a comparison reads is in the version", async () => {
  const { siteId, runId } = await measured();
  const read = new Set<string>();
  const query = vi.spyOn(db.$client, "query");
  await reportOf(siteId, runId);
  await reportOf(siteId, runId, true);
  await compare(siteId, runId, runId);
  for (const [first] of query.mock.calls as unknown as [string | { text: string }][]) {
    const text = typeof first === "string" ? first : first.text;
    // The version itself names its tables, which proves nothing.
    if (!text.includes("xmin")) for (const [, table] of text.matchAll(/(?:from|join) "(\w+)"/g)) read.add(table);
  }
  query.mockRestore();
  expect(read.size).toBeGreaterThan(8);
  // A run of an approved set is found through it, and no set changes once it is approved.
  expect([...read].filter((table) => !(table in READ) && table !== "question_set" && table !== TOLD_BY_ANSWER)).toEqual([]);
});

it("a source left out of the version cannot change without its answer", async () => {
  const { answerId } = await measured();
  const mine = eq(answerSource.answerId, answerId);
  await expect(db.update(answerSource).set({ cited: false }).where(mine)).rejects.toThrow();
  await expect(db.delete(answerSource).where(mine)).rejects.toThrow();
  expect(await db.select().from(answerSource).where(mine)).toHaveLength(1);
});

it("what nothing changed is put together once, and the same for everybody", async () => {
  const { siteId, runId } = await measured();
  expect(await reportOf(siteId, runId)).toBe(await reportOf(siteId, runId));
  expect(await compare(siteId, runId, runId)).toBe(await compare(siteId, runId, runId));
});

it("a new row, a changed one and one that is gone are seen at once", async () => {
  const { siteId, runId, answerId, readingId, by } = await measured();
  let last = await answersVersion(siteId);
  const change = async (work: PromiseLike<unknown>) => {
    await work;
    const version = await answersVersion(siteId);
    expect(version).not.toBe(last);
    last = version;
    return (await reportOf(siteId, runId))!;
  };
  expect((await reportOf(siteId, runId))!.rivals).toEqual([]);
  expect((await change(db.insert(firm).values({ siteId, name: "Serwis Nowak", host: "nowak.example", reason: "added", since: new Date(0) }))).rivals).toHaveLength(1);
  expect((await change(db.update(firm).set({ name: "Serwis Nowy" }).where(eq(firm.siteId, siteId)))).rivals[0].name).toBe("Serwis Nowy");
  expect((await change(db.update(firm).set({ alsoHosts: ["nowy.example"] }).where(eq(firm.siteId, siteId)))).rivals[0].alsoHosts).toEqual(["nowy.example"]);
  expect((await change(db.update(firm).set({ until: new Date(1) }).where(eq(firm.siteId, siteId)))).rivals).toEqual([]);
  expect((await change(db.delete(firm).where(eq(firm.siteId, siteId)))).rivals).toEqual([]);
  expect((await change(db.insert(answerRuling).values({ answerId, isUs: false, by }))).answers[0].isUs).toBe(false);
  expect((await change(db.insert(answerStatement).values({ readingId, position: 2, type: "phone", quote: "600", value: "600", verdict: "correct" }))).answers[0].statements).toHaveLength(2);
  await change(db.update(site).set({ brandVariants: ["Kowalski"] }).where(eq(site.id, siteId)));
  await change(db.insert(mentionData).values({ runId, part: "named google", value: {}, at: new Date() }));
});

it("what the worker notes about itself changes nothing", async () => {
  const { siteId } = await measured();
  const before = await answersVersion(siteId);
  await db.update(site).set({ workerSeenAt: new Date(), probedAt: new Date(), probeMs: 90, correctedAt: new Date() }).where(eq(site.id, siteId));
  expect(await answersVersion(siteId)).toBe(before);
});

it("a row changed in any of the tables gives another version", async () => {
  const { siteId, runId, answerId, by } = await measured();
  await db.insert(firm).values({ siteId, name: "Serwis Nowak", host: "nowak.example", reason: "added" });
  await db.insert(siteLookalike).values({ siteId, kind: "words", value: "Kowalski Meble", by });
  await db.insert(fact).values({ siteId, type: "price", value: "90 zł", source: "owner", reference: "email", sourceDate: "2026-12-20" });
  await db.insert(pageReading).values({ siteId, runId, address: "/", how: "html", title: "Serwis Kowalski", at: new Date() });
  await db.insert(mentionData).values({ runId, part: "named google", value: {}, at: new Date() });
  await db.insert(answerRuling).values({ answerId, isUs: true, by });
  await db.insert(statementDecision).values({ answerId, statement: "za 90 zł", verdict: "correct", by });
  for (const [table, about] of Object.entries(READ)) {
    const before = await answersVersion(siteId);
    // The same values written again: a new row for PostgreSQL. That of a site is told by what it says.
    const [column, value] = table === "site" ? ["brand", sql`'Serwis Nowy'`] : await columnOf(table);
    const { rowCount } = await db.transaction(async (tx) => {
      // What an assistant said is never rewritten by the app: the triggers that keep it so rest here.
      await tx.execute(sql`set local session_replication_role = replica`);
      return tx.execute(sql`update ${sql.identifier(table)} set ${sql.identifier(column)} = ${value} where ctid in (select one.ctid from ${sql.identifier(table)} one ${about(siteId)})`);
    });
    expect(rowCount, table).toBeGreaterThan(0);
    expect(await answersVersion(siteId), table).not.toBe(before);
  }
});
async function columnOf(table: string) {
  const { rows } = await db.execute<{ name: string }>(sql`select column_name as name from information_schema.columns where table_schema = 'public' and table_name = ${table} and is_generated = 'NEVER' order by ordinal_position limit 1`);
  return [rows[0].name, sql.identifier(rows[0].name)] as const;
}

it("another site changes nothing, and what is not committed is not seen", async () => {
  const [one, other] = [await measured(), await measured("nowak.example")];
  const before = await answersVersion(one.siteId);
  await db.insert(firm).values({ siteId: other.siteId, name: "Serwis Nowak", host: "nowak.example", reason: "added" });
  expect(await answersVersion(one.siteId)).toBe(before);
  await db.transaction(async (tx) => {
    await tx.execute(sql`update site set brand = 'Inny' where id = ${one.siteId}`);
    expect(await answersVersion(one.siteId)).toBe(before);
  });
  expect(await answersVersion(one.siteId)).not.toBe(before);
});
