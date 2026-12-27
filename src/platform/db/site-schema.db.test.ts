import { and, count, eq, isNull, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { asked, newMember, newSite } from "@/test/sites";
import { db } from "./client";
import { finding, firm, page, question, questionSet, round, run, runEvent, site, siteChange, siteOutage } from "./schema";

afterAll(() => db.$client.end());

/** What the database says: the constraint that refused, or the message of a trigger. */
const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "stored",
    (error: { cause?: { constraint?: string; message?: string } }) => error.cause?.constraint ?? error.cause?.message ?? String(error),
  );

describe("[D.1] one record for one thing", () => {
  it("the same address, page or active firm cannot exist twice; a firm that left may come back", async () => {
    const { id: siteId } = await newSite("one-record.example");
    expect(await refusal(newSite("one-record.example"))).toBe("site_address_unique");
    expect(await refusal(newSite("one-record.example", { basePath: "/pl" }))).toBe("stored");

    await db.insert(page).values({ siteId, address: "/cennik" });
    expect(await refusal(db.insert(page).values({ siteId, address: "/cennik" }))).toBe("page_address_unique");

    const rival = { siteId, name: "Rival", host: "rival.example", reason: "stands above us for 7 phrases" };
    const [first] = await db.insert(firm).values(rival).returning();
    expect(await refusal(db.insert(firm).values(rival))).toBe("firm_active_host_idx");
    await db.update(firm).set({ until: new Date() }).where(eq(firm.id, first.id));
    await db.insert(firm).values(rival);
    expect(await db.$count(firm, eq(firm.siteId, siteId))).toBe(2);
  });

  it("at most 5 firms are active, also when 12 arrive at once", async () => {
    const { id: siteId } = await newSite("five-firms.example");
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => refusal(db.insert(firm).values({ siteId, name: `Firm ${i}`, host: `firm-${i}.example`, reason: "recommended in answers" }))));
    expect(results.filter((r) => r === "stored")).toHaveLength(5);
    expect(new Set(results)).toEqual(new Set(["stored", "firm_active_limit"]));
    expect(await db.$count(firm, and(eq(firm.siteId, siteId), isNull(firm.until)))).toBe(5);
  });
});

it("a site is in one outage at a time under each name, and may be in another one after it ended", async () => {
  const { id: siteId } = await newSite("outage.example");
  const outage = { siteId, agent: "browser", since: new Date(), problem: "timeout" } as const;
  const [first] = await db.insert(siteOutage).values(outage).returning();
  expect(await refusal(db.insert(siteOutage).values(outage))).toBe("site_outage_open_idx");
  expect(await refusal(db.insert(siteOutage).values({ ...outage, agent: "bot" }))).toBe("stored");
  await db.update(siteOutage).set({ until: new Date() }).where(eq(siteOutage.id, first.id));
  expect(await refusal(db.insert(siteOutage).values(outage))).toBe("stored");
});

it("a site has one open round of one to three tasks, and the next one after it closed", async () => {
  const { id: siteId } = await newSite("round.example");
  const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
  const open = (number: number, count: number) => refusal(db.insert(round).values({ siteId, number, taskIds: ids.slice(0, count) }));
  expect([await open(1, 0), await open(1, 4), await open(0, 1)]).toEqual(["round_tasks_check", "round_tasks_check", "round_number_check"]);
  expect([await open(1, 3), await open(2, 1)]).toEqual(["stored", "round_open_idx"]);
  await db.update(round).set({ closedAt: new Date() }).where(eq(round.siteId, siteId));
  expect([await open(1, 1), await open(2, 1)]).toEqual(["round_number", "stored"]);
});

it("the alert about a drop starts at 20 points, and takes 1 to 100", async () => {
  const { id: siteId, alertDropPoints } = await newSite("threshold.example");
  expect(alertDropPoints).toBe(20);
  expect(await refusal(db.update(site).set({ alertDropPoints: 0 }).where(eq(site.id, siteId)))).toBe("site_alert_drop_check");
});

it("a new site is not measured by itself", async () => {
  const { id: siteId } = await newSite("rhythm-off.example");
  expect(await db.select({ since: site.measureSince }).from(site).where(eq(site.id, siteId))).toEqual([{ since: null }]);
});

it("[W.A] a competitor needs a reason and a way to recognise it, and a finding needs one of the five stages", async () => {
  const { id: siteId } = await newSite("anti-patterns.example");
  expect(await refusal(db.insert(firm).values({ siteId, name: "From the head", host: "guess.example", reason: " " }))).toBe("firm_reason_check");
  expect(await refusal(db.insert(firm).values({ siteId, name: "Unknown", reason: "seen in answers" }))).toBe("firm_identified_check");
  const claim = { siteId, strength: "strong", receiver: "task", code: "no_price", evidence: "hypothesis", confirmedBy: "Read the page" } as const;
  for (const stage of [0, 6]) expect(await refusal(db.insert(finding).values({ ...claim, stage }))).toBe("finding_stage_check");
  expect(await refusal(db.insert(finding).values({ ...claim, stage: 3 }))).toBe("stored");
});

it("[R.1] a finding is stored only with exactly the record its evidence label asks for", async () => {
  const { id: siteId } = await newSite("evidence.example");
  const base = { siteId, stage: 1, strength: "strong", receiver: "report", code: "not_in_index" } as const;
  const measured = { tool: "url_inspection", measuredAt: new Date(), parameters: { language: "pl" }, rawResponseId: crypto.randomUUID() };
  const store = (evidence: "confirmed" | "hypothesis" | "needs_access", record: object) => refusal(db.insert(finding).values({ ...base, evidence, ...record }));

  expect(await store("confirmed", measured)).toBe("stored");
  expect(await store("hypothesis", { confirmedBy: "Inspect the address in Search Console" })).toBe("stored");
  expect(await store("needs_access", { missingAccess: "Search Console" })).toBe("stored");

  for (const missing of Object.keys(measured)) expect(await store("confirmed", { ...measured, [missing]: null }), missing).toBe("finding_evidence_check");
  expect(await store("confirmed", { ...measured, tool: " " })).toBe("finding_evidence_check");
  expect(await store("confirmed", { ...measured, confirmedBy: "x" })).toBe("finding_evidence_check");
  expect(await store("hypothesis", {})).toBe("finding_evidence_check");
  expect(await store("hypothesis", { confirmedBy: " " })).toBe("finding_evidence_check");
  expect(await store("hypothesis", measured)).toBe("finding_evidence_check");
  expect(await store("needs_access", {})).toBe("finding_evidence_check");
  expect(await store("needs_access", { confirmedBy: "x" })).toBe("finding_evidence_check");
});

it("an approved question set and its questions cannot be changed, and an approval waits for a question under way", async () => {
  const { id: siteId } = await newSite("frozen.example");
  const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
  const approvedBy = await newMember();
  const [first] = await db.insert(question).values(await asked(siteId, set.id, 1, "Ile kosztuje przegląd?")).returning();
  const second = await asked(siteId, set.id, 2, "Kto robi przeglądy?");
  const third = await asked(siteId, set.id, 3, "Co to?");

  let approval: Promise<unknown> | undefined;
  await db.transaction(async (tx) => {
    await tx.insert(question).values(second);
    approval = db.update(questionSet).set({ approvedAt: new Date(), approvedBy }).where(eq(questionSet.id, set.id)).execute();
    expect(await Promise.race([approval.then(() => "approved"), new Promise((resolve) => setTimeout(resolve, 200, "waits"))])).toBe("waits");
  });
  await approval;

  const frozen = "an approved question set is frozen";
  expect(await refusal(db.insert(question).values(third))).toBe(frozen);
  expect(await refusal(db.update(question).set({ text: "?" }).where(eq(question.id, first.id)))).toBe(frozen);
  expect(await refusal(db.delete(question).where(eq(question.id, first.id)))).toBe(frozen);
  expect(await refusal(db.update(questionSet).set({ approvedAt: null }).where(eq(questionSet.id, set.id)))).toBe(frozen);
  expect(await refusal(db.delete(questionSet).where(eq(questionSet.id, set.id)))).toBe(frozen);
  expect(await db.$count(question, eq(question.questionSetId, set.id))).toBe(2);
});

it("events are append-only; they go with their run, or after 12 months when they are not of point zero", async () => {
  const { id: siteId } = await newSite("events.example");
  const [zero, trial] = await db.insert(run).values([{ siteId, kind: "point_zero" }, { siteId, kind: "trial" }]).returning();
  const old = sql`now() - interval '13 months'`;
  await db.insert(runEvent).values([
    { siteId, runId: zero.id, type: "run_queued", at: old },
    { siteId, runId: trial.id, type: "run_queued", at: old },
    { siteId, runId: trial.id, type: "run_started" },
    { siteId, type: "site_changed", at: old },
  ]);
  const refused = "run_event is append-only";
  expect(await refusal(db.update(runEvent).set({ code: "x" }).where(eq(runEvent.siteId, siteId)))).toBe(refused);
  expect(await refusal(db.execute(sql`truncate run_event`))).toBe(refused);
  expect(await refusal(db.delete(runEvent).where(eq(runEvent.type, "run_started")))).toBe(refused);
  expect(await refusal(db.delete(runEvent).where(eq(runEvent.runId, zero.id)))).toBe(refused);

  await db.delete(runEvent).where(and(eq(runEvent.siteId, siteId), eq(runEvent.type, "site_changed")));
  await db.delete(run).where(eq(run.id, trial.id));
  expect(await db.select({ runId: runEvent.runId }).from(runEvent).where(eq(runEvent.siteId, siteId))).toEqual([{ runId: zero.id }]);
});

it("a site is removed with everything under it, frozen questions and events included, and takes nothing of another site", async () => {
  const fill = async (host: string) => {
    const { id: siteId } = await newSite(host);
    const [set] = await db.insert(questionSet).values({ siteId, version: 1 }).returning();
    await db.insert(question).values(await asked(siteId, set.id, 1, "Kto?"));
    const approvedBy = await newMember();
    await db.update(questionSet).set({ approvedAt: new Date(), approvedBy }).where(eq(questionSet.id, set.id));
    const [address] = await db.insert(page).values({ siteId, address: "/" }).returning();
    const [rival] = await db.insert(firm).values({ siteId, name: "Rival", host: "rival.example", reason: "seen" }).returning();
    const [zero] = await db.insert(run).values({ siteId, kind: "point_zero", questionSetId: set.id }).returning();
    await db.insert(runEvent).values({ siteId, runId: zero.id, type: "run_queued" });
    await db.insert(siteChange).values({ siteId, pageId: address.id, at: new Date(), planned: true });
    await db.insert(finding).values({ siteId, runId: zero.id, pageId: address.id, firmId: rival.id, stage: 1, strength: "cheap", receiver: "input", code: "x", evidence: "needs_access", missingAccess: "logs" });
    return siteId;
  };
  const [gone, stays] = [await fill("gone.example"), await fill("stays.example")];
  await db.delete(site).where(eq(site.id, gone));
  for (const table of [questionSet, page, firm, run, runEvent, siteChange, finding]) {
    const rows = await db.select({ siteId: table.siteId, rows: count() }).from(table).where(sql`${table.siteId} in (${gone}, ${stays})`).groupBy(table.siteId);
    expect(rows).toEqual([{ siteId: stays, rows: 1 }]);
  }
});

it("a run has a mark of its own and no limit until one is given, which is above nothing", async () => {
  const { id: siteId } = await newSite("run-limit.example");
  const [one, other] = await db.insert(run).values([{ siteId, kind: "analysis" }, { siteId, kind: "positions" }]).returning();
  expect(one.readingLimit).toBeNull();
  expect(one.requestMark).not.toBe(other.requestMark);
  const limit = (readingLimit: string) => refusal(db.update(run).set({ readingLimit }).where(eq(run.id, one.id)));
  expect(await limit("0")).toBe("run_reading_limit_check");
  expect(await limit("1.00")).toBe("stored");
});
