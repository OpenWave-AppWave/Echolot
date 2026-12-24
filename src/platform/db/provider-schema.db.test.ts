import { eq, sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { newSite } from "@/test/sites";
import { db } from "./client";
import { providerCall, rawResponse, run, runStep, site } from "./schema";

afterAll(() => db.$client.end());

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "stored",
    (error: { cause?: { constraint?: string; message?: string } }) => error.cause?.constraint ?? error.cause?.message ?? String(error),
  );

type Call = typeof providerCall.$inferInsert;
const ask = (values: Partial<Call>) => db.insert(providerCall).values({ endpoint: "google_organic", mode: "queue", shared: true, askKey: "k1", ...values }).returning();
const settled = { state: "done", cost: "0.0006", readAt: new Date(), settledAt: new Date() } as const;

async function stepOf(siteId: string, kind: "point_zero" | "cycle" = "cycle") {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind }).returning();
  const [step] = await db.insert(runStep).values({ runId, position: 0, key: "ask" }).returning();
  return step.id;
}

it("one payment for a unit of a step, and one at a time for the same shared question of a site", async () => {
  const { id: siteId } = await newSite("paid-once.example");
  const runStepId = await stepOf(siteId);
  const [first] = await ask({ siteId, runStepId, unit: "q1" });
  expect(await refusal(ask({ siteId, runStepId, unit: "q1", askKey: "other" }))).toBe("provider_call_unit_idx");
  expect(await refusal(ask({ siteId, unit: "q2" }))).toBe("provider_call_open_idx");
  expect(await refusal(ask({ siteId, unit: "q2", shared: false }))).toBe("stored");
  expect(await refusal(ask({ siteId, runStepId, unit: "q1", repeat: 2, shared: false }))).toBe("stored");

  // Two questions without a site are the same question too.
  await ask({ askKey: "list" });
  expect(await refusal(ask({ askKey: "list" }))).toBe("provider_call_open_idx");

  // Only one that was certainly not taken releases its unit.
  await db.update(providerCall).set({ state: "released", settledAt: new Date() }).where(eq(providerCall.id, first.id));
  const [again] = await ask({ siteId, runStepId, unit: "q1" });
  await db.update(providerCall).set({ state: "failed", settledAt: new Date() }).where(eq(providerCall.id, again.id));
  expect(await refusal(ask({ siteId, runStepId, unit: "q1" }))).toBe("provider_call_unit_idx");
});

it("what was asked and answered cannot be changed or deleted; the final cost may come later", async () => {
  const { id: siteId } = await newSite("kept-calls.example");
  const [{ id }] = await ask({ siteId, parameters: { keyword: "a" } });
  const change = (values: Partial<Call>) => refusal(db.update(providerCall).set(values).where(eq(providerCall.id, id)));
  const kept = "provider_call keeps what was asked and answered";
  expect(await change({ parameters: { keyword: "b" } })).toBe(kept);
  expect(await change({ state: "ordered", taskId: "t-kept" })).toBe("stored");
  expect(await change({ taskId: "t-other" })).toBe(kept);
  expect(await change({ siteId: null })).toBe("provider_call belongs to its site");
  expect(await change({ state: "done" })).toMatch(/^provider_call_(settled|answer)_check$/);
  expect(await change(settled)).toBe("stored");
  expect(await change({ state: "failed" })).toBe(kept);
  expect(await change({ cost: "0" })).toBe("stored");
  expect(await refusal(db.delete(providerCall).where(eq(providerCall.id, id)))).toBe("provider_call is never deleted");
  expect(await refusal(db.execute(sql`truncate provider_call cascade`))).toBe("provider_call is never deleted");
});

it("a removed site takes its raw answers and leaves the amounts, without anything that names it", async () => {
  const { id: siteId } = await newSite("gone-calls.example");
  const [raw] = await db.insert(rawResponse).values({ siteId, body: Buffer.from("x"), bytes: 1 }).returning();
  const about = { siteId, runStepId: await stepOf(siteId), unit: "q", parameters: { target: "gone-calls.example" }, askedLocation: 2616, askedLanguage: "pl" };
  const [done] = await ask({ ...about, ...settled, rawResponseId: raw.id });
  // Two still open: without a site they must not collide with each other.
  const open = [await ask({ ...about, unit: "q2" }), await ask({ ...about, unit: "q3", askKey: "k2" })].map(([call]) => call.id);
  await db.delete(site).where(eq(site.id, siteId));
  const [left] = await db.select().from(providerCall).where(eq(providerCall.id, done.id));
  expect(left).toMatchObject({ cost: "0.0006", siteId: null, runStepId: null, rawResponseId: null, unit: null, askKey: null, parameters: null, askedLocation: null, askedLanguage: null });
  expect(await db.$count(rawResponse, eq(rawResponse.id, raw.id))).toBe(0);
  expect(await db.$count(providerCall, eq(providerCall.id, open[1]))).toBe(1);
});

it("[R.4] a raw answer is never changed, and is deleted only when it is old and not of point zero", async () => {
  const { id: siteId } = await newSite("raw-answers.example");
  const old = new Date(Date.now() - 740 * 86_400_000);
  const store = async (values: Partial<typeof rawResponse.$inferInsert>) => (await db.insert(rawResponse).values({ body: Buffer.from("x"), bytes: 1, ...values }).returning())[0].id;
  const drop = (id: string) => refusal(db.delete(rawResponse).where(eq(rawResponse.id, id)));
  const appendOnly = "raw_response is append-only";
  const fresh = await store({ siteId });
  expect(await drop(fresh)).toBe(appendOnly);
  expect(await refusal(db.update(rawResponse).set({ bytes: 2 }).where(eq(rawResponse.id, fresh)))).toBe(appendOnly);
  expect(await drop(await store({ siteId, createdAt: old }))).toBe("stored");
  expect(await drop(await store({}))).toBe(appendOnly);
  expect(await drop(await store({ createdAt: new Date(Date.now() - 31 * 86_400_000) }))).toBe("stored");
  const zero = await store({ siteId, createdAt: old });
  await db.insert(run).values({ siteId, kind: "point_zero", status: "done", createdAt: old });
  await ask({ siteId, runStepId: await stepOf(siteId, "cycle"), unit: "q", ...settled, rawResponseId: zero });
  expect(await drop(zero)).toBe(appendOnly);
});

it("a site can be removed in whatever order the database follows its references", async () => {
  // The order comes from the numbers the constraints got, which differ between databases. The one made last goes last.
  for (const last of ["run", "raw_response", "provider_call"]) {
    const { id: siteId } = await newSite(`order-${last.replace("_", "-")}.example`);
    const runStepId = await stepOf(siteId);
    const [raw] = await db.insert(rawResponse).values({ siteId, body: Buffer.from("x"), bytes: 1 }).returning();
    await ask({ siteId, runStepId, unit: "q", ...settled, rawResponseId: raw.id });
    const undone = await db
      .transaction(async (tx) => {
        const name = `${last}_site_id_site_id_fk`;
        await tx.execute(sql.raw(`alter table "${last}" drop constraint "${name}"`));
        await tx.execute(sql.raw(`alter table "${last}" add constraint "${name}" foreign key (site_id) references site(id) on delete ${last === "provider_call" ? "set null" : "cascade"}`));
        await tx.delete(site).where(eq(site.id, siteId));
        throw new Error("removed");
      })
      .catch((error: unknown) => (error as { cause?: Error }).cause?.message ?? (error as Error).message);
    expect(undone, last).toBe("removed");
  }
});
