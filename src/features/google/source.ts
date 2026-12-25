import { and, eq } from "drizzle-orm";
import { storable } from "@/lib/storable";
import { db, type Tx } from "@/platform/db/client";
import { analyticsRow, connectionTest, type GoogleKind, type GoogleSync, googleSource, rawResponse, runResult, searchRow, site, siteSource } from "@/platform/db/schema";
import { GoogleError, type Answer, WATCH_MS } from "@/platform/providers/google";
import { type StepContext, StepError, type StoreUnit } from "@/platform/runs/steps";
import { tokenOf } from "./access";
import { addDays, addMonths } from "@/lib/days";
import { nextMorning, planRead } from "./plan";

// What the three readings share: which property is read, with which token, what is kept and what a refusal means.

export type Source = typeof googleSource.$inferSelect & { property: string };

/** The connected property of a site; null when there is none or it needs a person. */
export async function connectedSource(siteId: string, kind: GoogleKind): Promise<Source | null> {
  const [found] = await db
    .select({ source: googleSource })
    .from(googleSource)
    .innerJoin(siteSource, and(eq(siteSource.siteId, googleSource.siteId), eq(siteSource.kind, googleSource.kind)))
    .where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind), eq(siteSource.state, "connected")));
  return found?.source.property ? (found.source as Source) : null;
}

/** Another property starts from nothing: rows of two are never read as one. */
async function startOver({ siteId, kind, property, dataProperty }: Source) {
  if (property === dataProperty) return;
  await db.transaction(async (tx) => {
    if (dataProperty) {
      await tx.delete(kind === "gsc" ? searchRow : analyticsRow).where(eq((kind === "gsc" ? searchRow : analyticsRow).siteId, siteId));
      if (kind === "ga4") await tx.delete(connectionTest).where(eq(connectionTest.siteId, siteId));
    }
    await tx.update(googleSource).set({ dataProperty: property, dataUntil: null, retryAt: null, sync: {} }).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));
  });
}

/** What a step starts from: the source, or the step has nothing to do. The next reading is planned for tomorrow. */
export async function beginRead({ siteId }: StepContext, kind: GoogleKind): Promise<Source> {
  const source = await connectedSource(siteId, kind);
  if (!source) throw new StepError("skip", "not_connected");
  await startOver(source);
  const [{ timeZone }] = await db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId));
  await planRead(db, siteId, nextMorning(timeZone));
  return (await connectedSource(siteId, kind))!;
}

/** The source of one unit; while Google asked for time, nothing is asked of it. */
export async function unitSource({ siteId }: StepContext, kind: GoogleKind): Promise<Source> {
  const source = await connectedSource(siteId, kind);
  if (!source) throw new StepError("final", "not_connected");
  // Chosen anew while this reading goes: the next one starts it from nothing, so that two are never stored together.
  if (source.property !== source.dataProperty) throw new StepError("final", "property_changed");
  if (source.retryAt && source.retryAt > new Date()) throw new StepError("later", "too_many");
  return source;
}

const tokens = new Map<string, { at: number; token: string }>();
/** An access token lives an hour. */
const TOKEN_MS = 45 * 60_000;

export async function tokenFor({ siteId, grantId }: Source) {
  const key = `${siteId}:${grantId}`;
  const kept = tokens.get(key);
  if (kept && Date.now() - kept.at < TOKEN_MS) return kept.token;
  for (const [other, { at }] of tokens) if (Date.now() - at >= TOKEN_MS) tokens.delete(other);
  const token = await tokenOf(siteId, grantId);
  tokens.set(key, { at: Date.now(), token });
  return token;
}

/** How long Google is left alone after it said "too many": a property's quota is counted by the hour. */
const WAIT_MS = { gsc: 15 * 60_000, ga4: 60 * 60_000 };

/**
 * What a refusal of Google means for a step. A lost access marks the source, never the provider: other sites go on.
 * `aside`: the report is not what the access was given for, so its refusal marks nothing.
 */
export async function refused(error: unknown, { siteId, kind, grantId }: Source, aside = false): Promise<never> {
  if (!(error instanceof GoogleError)) throw error;
  if (error.code === "too_many") {
    await db.update(googleSource).set({ retryAt: new Date(Date.now() + WAIT_MS[kind]) }).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));
    throw new StepError("later", "too_many");
  }
  if (["not_sent", "no_answer", "provider_error"].includes(error.code)) throw new StepError("retry", error.code);
  if (error.auth && !aside) {
    tokens.delete(`${siteId}:${grantId}`);
    await db.transaction(async (tx) => {
      // The address way is watched, so that access given back is noticed with the page closed.
      if (!grantId) await tx.update(googleSource).set({ watchUntil: new Date(Date.now() + WATCH_MS) }).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));
      await tx.update(siteSource).set({ state: "needs_attention", lastErrorCode: error.code }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind), eq(siteSource.state, "connected")));
    });
  }
  throw new StepError("final", error.code);
}

/**
 * What is noted about the property so far, or null when it is no longer the one that was asked. The row stays locked, so
 * that nobody changes it while rows are written.
 */
export async function stillReads(tx: Tx, { siteId, kind, property }: Source) {
  const [now] = await tx.select({ property: googleSource.property, sync: googleSource.sync }).from(googleSource).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind))).for("update");
  return now?.property === property ? now.sync : null;
}

export const note = (tx: Tx, { siteId, kind }: Source, sync: GoogleSync) => tx.update(googleSource).set({ sync }).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));

/** Answers kept whole, each with what was asked. */
export async function keep(tx: Tx, { siteId, kind, property }: Source, report: string, answers: Answer["raw"][], period?: { from: string; to: string }) {
  if (answers.length) await tx.insert(rawResponse).values(answers.map(({ packed, bytes }) => ({ siteId, body: packed, bytes, about: { source: kind, property, report, ...period } })));
}

/** The most rows one report of one month keeps. What is over is left out, and the screen says so. */
export const CAP = { rows: 50_000 };

/** An answer too large to take is asked for again in pages a quarter the size; under this the report is left as cut. */
export const SMALLEST_PAGE = 500;
export const tooLarge = (error: unknown) => error instanceof GoogleError && error.code === "too_large";

/** The last days that were read are read again: Google completes them late. */
export const AGAIN_DAYS = 10;

/** A month that is over and complete, and that a reading which stopped later has stored: not asked for again. */
export const isRead = ({ sync }: Source, unit: string, { startDate, endDate }: { startDate: string; endDate: string }, today: string) =>
  !!sync.done?.includes(unit) && endDate < addDays(today, -AGAIN_DAYS) && endDate === addDays(addMonths(startDate, 1), -1);

/** Stores a unit and notes that it is stored. */
export const unitDone =
  (source: Source, unit: string, write: (tx: Tx, sync: GoogleSync) => Promise<Partial<GoogleSync> | void>): StoreUnit =>
  async (tx) => {
    const sync = await stillReads(tx, source);
    if (!sync) return "unusable";
    const added = await write(tx, sync);
    await note(tx, source, { ...sync, ...added, done: [...new Set([...(sync.done ?? []), unit])] });
  };

/** The end of a reading, once every other unit of it is stored. */
export async function endOfReading(source: Source, { runStepId }: StepContext, units: string[], newest: (tx: Tx) => Promise<string | null>): Promise<StoreUnit> {
  const missing = units.filter((unit) => unit !== "end" && !source.sync.done?.includes(unit));
  if (missing.length) {
    const passed = await db.select({ unit: runResult.unit }).from(runResult).where(eq(runResult.runStepId, runStepId));
    // Counted by this run and not noted: the property was changed on the way, and this run cannot give the history of the new one.
    if (passed.some(({ unit }) => missing.includes(unit))) throw new StepError("final", "property_changed");
    // One that Google put off keeps the history open.
    throw new StepError("later", "too_many");
  }
  return async (tx) => {
    const sync = await stillReads(tx, source);
    if (!sync) return "unusable";
    await finished(tx, source, { dataUntil: await newest(tx), sync: { ...sync, history: true, done: undefined } });
  };
}

/** The reading of a source came through to the end. */
async function finished(tx: Tx, { siteId, kind }: Source, values: Partial<typeof googleSource.$inferInsert>) {
  await tx.update(googleSource).set({ ...values, retryAt: null }).where(and(eq(googleSource.siteId, siteId), eq(googleSource.kind, kind)));
  await tx.update(siteSource).set({ lastSuccessAt: new Date(), lastErrorCode: null }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind), eq(siteSource.state, "connected")));
}

/** Text of Google's answer as the database takes it. */
export const clean = (text: string) => storable("", text) as string;
/** Rows are written in parts: one statement takes only so many values. */
export const chunks = <T>(rows: T[], size = 2000) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));
