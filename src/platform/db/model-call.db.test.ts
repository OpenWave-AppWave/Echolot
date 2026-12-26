import { eq, sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { newSite } from "@/test/sites";
import { db } from "./client";
import { modelCall, rawResponse, run, runStep, site } from "./schema";

afterAll(() => db.$client.end());

const refusal = (work: Promise<unknown>) =>
  work.then(
    () => "stored",
    (error: { cause?: { constraint?: string; message?: string } }) => error.cause?.constraint ?? error.cause?.message ?? String(error),
  );
type Call = typeof modelCall.$inferInsert;
const ask = (values: Partial<Call>) => db.insert(modelCall).values({ job: "read_site", promptVersion: 1, modelAsked: "example/m", askKey: "k", ...values }).returning();
const done = { state: "done", modelReturned: "example/m", generationId: "gen-1", tokensIn: 5, tokensOut: 3, tokensCached: 2, tokensCacheWrite: 1, cost: "0.0006", settledAt: new Date() } as const;
async function stepOf(siteId: string) {
  const [{ id: runId }] = await db.insert(run).values({ siteId, kind: "cycle" }).returning();
  return (await db.insert(runStep).values({ runId, position: 0, key: "read" }).returning())[0].id;
}

it("one request for an attempt of a unit", async () => {
  const { id: siteId } = await newSite("model-once.example");
  const runStepId = await stepOf(siteId);
  await ask({ siteId, runStepId, unit: "u" });
  expect(await refusal(ask({ siteId, runStepId, unit: "u" }))).toBe("model_call_unit_idx");
  expect(await refusal(ask({ siteId, runStepId, unit: "u", attempt: 2 }))).toBe("stored");
});

it("what was asked and answered cannot be changed or deleted; the final cost may come later", async () => {
  const { id: siteId } = await newSite("model-kept.example");
  const [{ id }] = await ask({ siteId, reserved: "0.002" });
  const change = (values: Partial<Call>) => refusal(db.update(modelCall).set(values).where(eq(modelCall.id, id)));
  const kept = "model_call keeps what was asked and answered";
  for (const values of [{ modelAsked: "example/other" }, { promptVersion: 2 }, { job: "write_article" }, { askKey: "x" }, { reserved: "0.001" }, { reserved: null }]) expect(await change(values)).toBe(kept);
  expect(await change({ siteId: null })).toBe("model_call belongs to its site");
  expect(await change({ state: "done" })).toMatch(/^model_call_(settled|answer)_check$/);
  expect(await change({ code: "not a code", state: "failed", settledAt: new Date() })).toBe("model_call_code_check");
  expect(await change(done)).toBe("stored");
  for (const values of [{ state: "failed" }, { modelReturned: "example/other" }, { tokensOut: 9 }, { tokensCached: 9 }, { tokensCacheWrite: null }] as const) expect(await change(values)).toBe(kept);
  expect(await change({ cost: "0.0007" })).toBe("stored");
  expect(await refusal(db.delete(modelCall).where(eq(modelCall.id, id)))).toBe("model_call is never deleted");
  expect(await refusal(db.execute(sql`truncate model_call cascade`))).toBe("model_call is never deleted");
});

it("a request from before the cache tokens and the reservation were kept has no data there, and its cost may still come", async () => {
  const { id: siteId } = await newSite("model-old.example");
  const [{ id }] = await ask({ siteId });
  await db.update(modelCall).set({ ...done, tokensCached: undefined, tokensCacheWrite: undefined }).where(eq(modelCall.id, id));
  await db.update(modelCall).set({ cost: "0.0007" }).where(eq(modelCall.id, id));
  expect((await db.select().from(modelCall).where(eq(modelCall.id, id)))[0]).toMatchObject({ cost: "0.0007", tokensCached: null, tokensCacheWrite: null, reserved: null });
});

it("a site can be removed in whatever order the database follows its references; the amounts stay without its name", async () => {
  for (const last of ["run", "raw_response", "model_call", null]) {
    const { id: siteId } = await newSite(`model-order-${last?.replace("_", "-") ?? "real"}.example`);
    const runStepId = await stepOf(siteId);
    const [raw] = await db.insert(rawResponse).values({ siteId, body: Buffer.from("x"), bytes: 1 }).returning();
    const [call] = await ask({ siteId, runStepId, unit: "q", ...done, rawResponseId: raw.id });
    await ask({ siteId, runStepId, unit: "open" });
    if (!last) {
      await db.delete(site).where(eq(site.id, siteId));
      const [left] = await db.select().from(modelCall).where(eq(modelCall.id, call.id));
      expect(left).toMatchObject({ cost: "0.0006", modelAsked: "example/m", siteId: null, runStepId: null, rawResponseId: null, unit: null, askKey: null, generationId: null });
      expect(await db.$count(rawResponse, eq(rawResponse.id, raw.id))).toBe(0);
      continue;
    }
    const undone = await db
      .transaction(async (tx) => {
        const name = `${last}_site_id_site_id_fk`;
        await tx.execute(sql.raw(`alter table "${last}" drop constraint "${name}"`));
        await tx.execute(sql.raw(`alter table "${last}" add constraint "${name}" foreign key (site_id) references site(id) on delete ${last === "model_call" ? "set null" : "cascade"}`));
        await tx.delete(site).where(eq(site.id, siteId));
        throw new Error("removed");
      })
      .catch((error: unknown) => (error as { cause?: Error }).cause?.message ?? (error as Error).message);
    expect(undone, last).toBe("removed");
  }
});
