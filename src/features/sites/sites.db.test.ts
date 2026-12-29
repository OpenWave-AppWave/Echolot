import { randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import { eq, sql } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { afterAll, beforeAll, expect, it } from "vitest";
import { adminChange } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, analyticsRow, answer, answerReading, answerRuling, answerSource, answerStatement, article, bingCrawl, bingFeed, bingPage, bingRow, bingSource, bingTitle, botHit, changeSubmission, connectionTest, connectLink, copilotImport, copilotRow, enquiryCount, fact, finding, firm, followedPhrase, googleGrant, googleSource, guideStep, indexNow, logAlive, logDay, logSource, mentionData, modelCall, page, pageCard, pageInspection, pageReading, panelConfirmation, phrase, place, positionReading, providerCall, question, questionSet, rawResponse, review, round, run, runEvent, runEventDaily, runPlan, runPlatform, runScore, searchRow, session, site, siteChange, siteLookalike, sitemapAddress, siteOutage, siteProbe, siteProposal, siteSource, siteVisit, statementDecision, task, taskDecision, topic, topicAnswer, user } from "@/platform/db/schema";
import { executeRun } from "@/platform/runs/execute-run";
import { foldOldEvents } from "@/platform/runs/retention";
import { alreadyMeasured, runAgain, startRun } from "@/platform/runs/start-run";
import { asked, newMember, newSite } from "@/test/sites";
import { exportSite } from "./export";
import { connectionsLeft } from "./menu";
import { openDisagreements } from "./recognition/facts";
import { removeSite } from "./remove";

let boss: PgBoss;
beforeAll(async () => {
  boss = new PgBoss(process.env.DATABASE_URL!);
  boss.on("error", () => {});
  await boss.start();
  for (const kind of ["trial", "point-zero"]) await boss.createQueue(`run-${kind}`);
});
afterAll(async () => {
  await boss.stop({ graceful: false });
  await db.$client.end();
});

async function signedInAs(role: "admin" | "member") {
  const by = { id: randomUUID(), sessionId: randomUUID() };
  await db.insert(user).values({ id: by.id, name: "Ola", email: `${by.id}@example.com`, role });
  await db.insert(session).values({ id: by.sessionId, token: randomUUID(), userId: by.id, expiresAt: new Date(Date.now() + 3_600_000), updatedAt: new Date() });
  return by;
}

/** A site with a record in every table that belongs to one. */
async function fullSite(host: string) {
  const { id: siteId } = await newSite(host);
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [first] = await db.insert(question).values(await asked(siteId, set.id, 1, "Which firm is good?")).returning();
  const [searched] = await db.insert(phrase).values({ siteId, text: "firm", country: "US", language: "en", origin: "made" }).returning();
  const [address] = await db.insert(page).values({ siteId, address: "/" }).returning();
  const [rival] = await db.insert(firm).values({ siteId, name: "Rival", host: "rival.example", reason: "seen" }).returning();
  const started = await startRun(boss, { siteId, kind: "trial" });
  if (!started.ok) throw new Error(started.error);
  await executeRun(started.runId, { trial: [{ key: "one", units: () => ["a", "b"], run: async () => {} }] }, new AbortController().signal);
  await db.insert(runPlatform).values({ runId: started.runId, platform: "chatgpt", state: "ready", language: "en" });
  const [given] = await db.insert(answer).values({ siteId, runId: started.runId, questionId: first.id, platform: "chatgpt", origin: "app", repetition: 1, attempt: 1, state: "valid", basis: "searched", text: "This one.", language: "en", answeredAt: new Date() }).returning();
  await db.insert(answerSource).values({ answerId: given.id, position: 1, url: "https://rival.example/", host: "rival.example", cited: true });
  const by = await newMember();
  const [follows] = await db.insert(followedPhrase).values({ phraseId: searched.id, siteId, purpose: "offer", locationCode: 2840, core: true, onMaps: true, addedBy: by }).returning();
  await db.insert(positionReading).values({ followedId: follows.id, siteId, surface: "google", day: "2026-12-20", rank: 3, url: `https://${host}/` });
  const version = { model: "example/m", promptVersion: 1 };
  const [read] = await db.insert(answerReading).values({ siteId, answerId: given.id, runId: started.runId, ...version, madeWith: "x", treatment: "described", quote: "This one." }).returning();
  await db.insert(answerStatement).values({ readingId: read.id, position: 1, type: "phone", quote: "This one.", value: "1", verdict: "invented" });
  await db.insert(statementDecision).values({ answerId: given.id, statement: "phone this one", verdict: "correct", by });
  await db.insert(answerRuling).values({ answerId: given.id, isUs: true, by });
  await db.insert(siteLookalike).values({ siteId, kind: "words", value: "Other", by });
  await db.insert(mentionData).values({ runId: started.runId, part: "named google", value: {}, at: new Date() });
  await db.insert(siteSource).values({ siteId, kind: "gsc", state: "connected" });
  const [grant] = await db.insert(googleGrant).values({ siteId, email: "owner@example.com", sealedToken: "sealed-token-of-the-test" }).returning();
  await db.insert(bingSource).values({ siteId, siteUrl: `https://${host}/`, sealedKey: "sealed-key-of-the-test", confirmedAt: new Date() });
  await db.insert(bingRow).values({ siteId, grain: "query", day: "2026-12-14", key: "naprawa", clicks: 1, impressions: 9 });
  await db.insert(bingCrawl).values({ siteId, day: "2026-12-14", crawled: 3 });
  await db.insert(bingPage).values({ siteId, pageId: address.id, day: "2026-12-14", readAt: new Date() });
  await db.insert(bingTitle).values({ siteId, pageId: address.id, at: new Date(), by, said: "Naprawa", today: "Naprawa" });
  const [file] = await db.insert(copilotImport).values({ siteId, report: "daily", fromDay: "2026-12-14", toDay: "2026-12-14", added: 1, changed: 0, at: new Date(), by }).returning();
  await db.insert(copilotRow).values({ siteId, importId: file.id, day: "2026-12-14", citations: 2 });
  await db.insert(logDay).values({ siteId, day: "2026-12-14", receivedAt: new Date() });
  await db.insert(logSource).values({ siteId, kind: "app", tokenHash: `hash-of-the-test-${siteId}` });
  await db.insert(logAlive).values({ siteId, hour: new Date() });
  await db.insert(botHit).values({ siteId, hash: "h", at: new Date(), bot: "GPTBot", kind: "page", method: "GET", path: "/", userAgent: "GPTBot/1.4", source: "upload", verdict: "unverified" });
  await db.insert(bingFeed).values({ siteId, url: `https://${host}/sitemap.xml` });
  await db.insert(indexNow).values({ siteId, key: "key-of-the-test" });
  await db.insert(sitemapAddress).values({ siteId, url: `https://${host}/`, seenAt: new Date(), isNew: false });
  await db.insert(changeSubmission).values({ siteId, pageId: address.id, channel: "indexnow", url: `https://${host}/`, covers: new Date(), accepted: true, sentAt: new Date() });
  await db.insert(googleSource).values({ siteId, kind: "gsc", grantId: grant.id, property: `sc-domain:${host}`, dataProperty: `sc-domain:${host}`, confirmedAt: new Date(), facts: { seen: [{ property: "sc-domain:seen.example", name: "seen.example", matches: false }], matches: true } });
  await db.insert(runPlan).values({ siteId, kind: "cycle", startsAt: new Date("2099-01-01") });
  await db.insert(searchRow).values({ siteId, day: "2026-12-20", scope: "all", grain: "total", keys: [], clicks: 1, impressions: 2 });
  await db.insert(analyticsRow).values({ siteId, day: "2026-12-20", report: "all", sessions: 1 });
  await db.insert(pageInspection).values({ siteId, pageId: address.id, day: "2026-12-20", verdict: "PASS" });
  await db.insert(connectionTest).values({ siteId, status: "pending" });
  await db.insert(enquiryCount).values({ siteId, month: "2026-11-01", count: 1 });
  await db.insert(panelConfirmation).values({ siteId, setting: "gsc_ai", by });
  await db.insert(guideStep).values({ siteId, guide: "bing", step: 2 });
  await db.insert(connectLink).values({ siteId, tokenHash: `hash-of-the-test-${siteId}`, createdBy: by, expiresAt: new Date() });
  await db.insert(place).values({ siteId, host: "portal.example" });
  await db.insert(article).values({ siteId, topicId: first.topicId });
  await db.insert(siteChange).values({ siteId, pageId: address.id, at: new Date(), planned: true });
  await db.insert(siteOutage).values({ siteId, agent: "browser", since: new Date() });
  await db.insert(siteVisit).values({ siteId, userId: by, seenAt: new Date() });
  await db.insert(finding).values({ siteId, runId: started.runId, pageId: address.id, firmId: rival.id, stage: 1, strength: "cheap", receiver: "input", code: "x", evidence: "needs_access", missingAccess: "logs" });
  await db.insert(runEventDaily).values({ siteId, day: "2025-01-01", type: "result_stored", count: 7 });
  const [raw] = await db.insert(rawResponse).values({ siteId, body: gzipSync(`{"of":"${host}"}`), bytes: 20 }).returning();
  // Of Google: an answer of the chosen property is the site's, one of a property chosen before is not.
  await db.insert(rawResponse).values([`sc-domain:${host}`, "sc-domain:previous.example"].map((property) => ({ siteId, body: gzipSync(`{"rows":"of ${property}"}`), bytes: 20, about: { source: "gsc" as const, property, report: "all:total" } })));
  await db.insert(providerCall).values({ endpoint: "google_results", mode: "live", siteId, askKey: "k", shared: true, parameters: {}, state: "done", cost: "0.0012", rawResponseId: raw.id, readAt: new Date(), settledAt: new Date() });
  await db.insert(modelCall).values({ job: "read_site", promptVersion: 1, modelAsked: "example/m", modelReturned: "example/m", siteId, askKey: "k", state: "done", cost: "0.001", rawResponseId: raw.id, settledAt: new Date() });
  const [reading] = await db.insert(pageReading).values({ siteId, runId: started.runId, pageId: address.id, address: "/", how: "html", at: new Date(), rawResponseId: raw.id }).returning();
  await db.insert(fact).values({ siteId, type: "price", value: "1200", source: "site", quote: "From 1200", pageId: address.id, pageReadingId: reading.id });
  await db.insert(review).values({ siteId, reviewId: "one", rating: 5, at: new Date(), readAt: new Date(), rawResponseId: raw.id });
  await db.insert(siteProbe).values({ siteId, runId: started.runId, pageId: address.id, kind: "page", address: "/", rawResponseId: raw.id, at: new Date() });
  await db.insert(siteProbe).values({ siteId, runId: started.runId, firmId: rival.id, kind: "firm_page", address: "https://rival.example/", rawResponseId: raw.id, at: new Date() });
  await db.insert(siteProposal).values({ siteId, field: "profile", value: {}, runId: started.runId });
  await db.insert(pageCard).values({ siteId, runId: started.runId, pageId: address.id, address: "/", promptVersion: 1, problem: "unusable" });
  const [wanted] = await db.select({ id: topic.id }).from(topic).where(eq(topic.siteId, siteId));
  await db.insert(topicAnswer).values({ runId: started.runId, topicId: wanted.id, state: "no", missing: "a price", model: "example/m", promptVersion: 1 });
  await db.insert(runScore).values({ siteId, runId: started.runId, version: 1, rulesVersion: 1, stages: [], gate: [], inputs: {} });
  const [work] = await db.insert(task).values({ siteId, matter: "noindex", place: "", strength: "strong", impact: 3, effort: "s", owner: "us", area: "technical", phase: "F5", isGuess: false, reasons: [] }).returning({ id: task.id });
  await db.insert(taskDecision).values({ taskId: work.id, kind: "dismissed", reason: "not ours" });
  await db.insert(round).values({ siteId, number: 1, taskIds: [work.id] });
  return { siteId, runId: started.runId };
}

/** Every table that belongs to a site, found by walking the foreign keys, with how to pick the rows of one. */
async function tablesOfSite() {
  const { rows } = await db.execute<{ child: string; col: string; parent: string }>(sql`
    select c.conrelid::regclass::text as child, a.attname as col, c.confrelid::regclass::text as parent
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1] where c.contype = 'f' and (c.confdeltype = 'c' or c.confrelid = 'site'::regclass)`);
  const found = new Map<string, string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const { child, col, parent } of rows) {
      const where = parent === "site" ? `${col} = $1` : found.has(parent) ? `${col} in (select id from ${parent} where ${found.get(parent)})` : null;
      if (where && !found.has(child)) grew = Boolean(found.set(child, where));
    }
  }
  return found;
}
const countRows = async (tables: Map<string, string>, id: string) =>
  Object.fromEntries(await Promise.all([...tables].map(async ([table, where]) => [table, (await db.$client.query(`select count(*)::int as n from ${table} where ${where}`, [id])).rows[0].n as number] as const)));
const read = async (id: string) => {
  let text = "";
  for await (const part of exportSite(id)) text += part;
  return text;
};

it("a site is deleted whatever order its tables are emptied in", async () => {
  const mine = [...(await tablesOfSite()).keys()];
  // A key that neither cascades nor waits for the end works or fails by the order in which PostgreSQL happens to fire its triggers.
  const { rows } = await db.execute<{ name: string; child: string; parent: string }>(sql`
    select conname as name, conrelid::regclass::text as child, confrelid::regclass::text as parent from pg_constraint where contype = 'f' and confdeltype in ('a', 'r') and not condeferred`);
  expect(rows.filter(({ child, parent }) => mine.includes(child) && mine.includes(parent))).toEqual([]);
});

it("the download holds every record of the site and none of another", async () => {
  const [{ siteId }, other] = [await fullSite("export.example"), await fullSite("other.example")];
  const text = await read(siteId);
  // What an access saw and could be chosen is not the site's data.
  expect(text).not.toContain("seen.example");
  for (const secret of ["hash-of-the-test", "sealed-token-of-the-test", "sealed-key-of-the-test"]) expect(text).not.toContain(secret);
  // Nor the mark that closes untrusted text in a request to the model.
  expect(text).not.toContain("requestMark");
  const file = JSON.parse(text) as Record<string, unknown>;
  const counts = await countRows(await tablesOfSite(), siteId);
  expect(Object.values(counts).every((n) => n > 0), JSON.stringify(counts)).toBe(true);
  // When members opened the site is about them and not about the website.
  expect(counts.site_visit).toBe(1);
  delete counts.site_visit;
  expect(text).not.toContain("prevAt");
  const lists = Object.entries(file).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]));
  expect(lists).toHaveLength(Object.keys(counts).length);
  // One raw answer is of a property chosen before, and stays out.
  expect(lists.map(([, list]) => list.length).sort()).toEqual(Object.values({ ...counts, raw_response: counts.raw_response - 1 }).sort());
  expect(text).not.toContain(other.siteId);
  expect(file.rawAnswers).toMatchObject([{ body: '{"of":"export.example"}' }, { body: '{"rows":"of sc-domain:export.example"}', about: { property: "sc-domain:export.example" } }]);
  expect(await read(randomUUID())).toBe("");
  // Stored rows of a property chosen before, which no reading has started over yet, stay out as well.
  await db.update(googleSource).set({ property: "sc-domain:another.example" }).where(eq(googleSource.siteId, siteId));
  expect(JSON.parse(await read(siteId))).toMatchObject({ searchRows: [] });
});

it("an admin who types the address removes the site with everything, its jobs too; nobody else and nothing less does", async () => {
  const [{ siteId, runId }, other] = [await fullSite("remove.example"), await fullSite("stays-too.example")];
  const [admin, member] = [await signedInAs("admin"), await signedInAs("member")];
  const remove = (by: typeof admin, typed: string) => adminChange(by, { password: null, shared: true }, (step) => removeSite(step, siteId, typed));
  const tables = await tablesOfSite();
  const [before, others] = [await countRows(tables, siteId), await countRows(tables, other.siteId)];
  expect(await remove(member, "remove.example")).toEqual({ ok: false, error: "unauthorized" });
  for (const typed of ["", "stays-too.example", "remove.example/pl", "remove"]) expect(await remove(admin, typed)).toEqual({ ok: false, error: "address_differs" });
  expect(await countRows(tables, siteId)).toEqual(before);

  expect(await remove(admin, " https://www.Remove.example/ ")).toEqual({ ok: true });
  expect(Object.values(await countRows(tables, siteId)).every((n) => n === 0)).toBe(true);
  expect(await countRows(tables, other.siteId)).toEqual(others);
  const { rows } = await db.execute<{ data: { runId: string } }>(sql`select data from pgboss.job where name = 'run-trial'`);
  expect(rows.map(({ data }) => data.runId)).toContain(other.runId);
  expect(rows.map(({ data }) => data.runId)).not.toContain(runId);
  expect(await db.select({ detail: accountEvent.detail, actorId: accountEvent.actorId }).from(accountEvent).where(eq(accountEvent.type, "site_removed"))).toEqual([{ detail: "remove.example", actorId: admin.id }]);
  expect(await remove(admin, "remove.example")).toEqual({ ok: false, error: "site_gone" });
});

it("old events become daily counts in the site's time zone; point zero and the last 12 months stay", async () => {
  const { id: siteId } = await newSite("old.example", { timeZone: "America/New_York" });
  const [zero, trial] = await db.insert(run).values([{ siteId, kind: "point_zero" }, { siteId, kind: "trial" }]).returning();
  // 3:00 UTC is still the day before in New York.
  const old = new Date("2025-03-02T03:00:00Z");
  const events = (runId: string, at: Date, n: number) => Array.from({ length: n }, () => ({ siteId, runId, type: "result_stored" as const, at }));
  await db.insert(runEvent).values([...events(trial.id, old, 5), ...events(zero.id, old, 2), ...events(trial.id, new Date(), 3), { siteId, type: "site_changed", at: old }]);
  await foldOldEvents(2);
  await foldOldEvents(2);
  expect(await db.select({ day: runEventDaily.day, type: runEventDaily.type, count: runEventDaily.count }).from(runEventDaily).where(eq(runEventDaily.siteId, siteId)).orderBy(runEventDaily.type)).toEqual([
    { day: "2025-03-01", type: "result_stored", count: 5 },
    { day: "2025-03-01", type: "site_changed", count: 1 },
  ]);
  expect(await db.$count(runEvent, eq(runEvent.siteId, siteId))).toBe(5);
  await db.delete(site).where(eq(site.id, siteId));
});

it("a failed run starts again as a new one with the same parameters and questions, once", async () => {
  const { id: siteId } = await newSite("again.example");
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const [failed] = await db.insert(run).values({ siteId, questionSetId: set.id, kind: "trial", status: "partial", parameters: { city: "Warszawa" } }).returning();
  const tries = await Promise.all([1, 2, 3].map(() => runAgain(boss, siteId, failed.id)));
  expect(tries.filter(({ ok }) => ok)).toHaveLength(1);
  const runs = await db.select().from(run).where(eq(run.siteId, siteId));
  expect(runs).toHaveLength(2);
  for (const one of runs) expect(one).toMatchObject({ parameters: { city: "Warszawa" }, questionSetId: set.id });
  const { id: stranger } = await newSite("stranger.example");
  expect(await runAgain(boss, stranger, failed.id)).toEqual({ ok: false, error: "run_changed" });
});

it("[E.3] point zero of a site is measured once: only a failed one starts again, and nothing is tried out after it", async () => {
  const { id: siteId } = await newSite("zero.example");
  const start = () => startRun(boss, { siteId, kind: "point_zero" }, alreadyMeasured(siteId));
  const end = (status: "failed" | "partial" | "done", runId: string) => db.update(run).set({ status }).where(eq(run.id, runId));
  const [tried] = await db.insert(run).values({ siteId, kind: "trial", status: "partial" }).returning();
  const refused = { ok: false, error: "already_measured" };
  const clicks = await Promise.all([start(), start(), start()]);
  expect(clicks.filter(({ ok }) => ok)).toHaveLength(1);
  expect(clicks.filter(({ ok }) => !ok)).toEqual([refused, refused]);
  const { runId } = clicks.find((one) => one.ok) as { runId: string };

  await end("failed", runId);
  const again = await runAgain(boss, siteId, runId);
  if (!again.ok) throw new Error(again.error);
  await end("partial", again.runId);
  for (const id of [again.runId, runId, tried.id]) expect(await runAgain(boss, siteId, id)).toEqual(refused);
  expect(await start()).toEqual(refused);
  await end("done", again.runId);
  expect(await start()).toEqual(refused);
  // The database holds it too, whoever asks.
  await expect(db.insert(run).values({ siteId, kind: "point_zero" })).rejects.toMatchObject({ cause: { constraint: "run_point_zero_once" } });
  expect(await db.$count(run, eq(run.siteId, siteId))).toBe(3);
});

it("the sources a person still has to connect are counted, and a register nobody built has no count", async () => {
  const { id } = await newSite("menu.example.com");
  expect([await connectionsLeft(id), await openDisagreements(id)]).toEqual([4, null]);
  await db.insert(siteSource).values([{ siteId: id, kind: "gsc", state: "connected" }, { siteId: id, kind: "ga4", state: "needs_attention" }, { siteId: id, kind: "dataforseo", state: "connected" }]);
  expect(await connectionsLeft(id)).toBe(3);
  // A token alone connects nothing: its sender has to call.
  await db.insert(logSource).values({ siteId: id, kind: "server", tokenHash: randomUUID() });
  expect(await connectionsLeft(id)).toBe(3);
  await db.update(logSource).set({ heartbeatAt: new Date() }).where(eq(logSource.siteId, id));
  expect(await connectionsLeft(id)).toBe(2);
  await db.delete(site).where(eq(site.id, id));
});
