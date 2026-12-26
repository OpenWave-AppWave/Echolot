import { createHash, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { and, asc, desc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db, withoutQueryValues } from "@/platform/db/client";
import { appSetting, modelCall, providerError, rawResponse, run, runStep, site } from "@/platform/db/schema";
import { costsOf, runCostOf } from "@/platform/providers/costs";
import { pausedProviders, stopProvider } from "@/platform/providers/errors";
import { TransportError } from "@/platform/providers/http";
import { readRaw, untilStored } from "@/platform/providers/raw-answer";
import { AT_LIMIT, StepError } from "@/platform/runs/steps";
import { mostOf, pricesOf, roomFor } from "./budget";
import { current, PROVIDER } from "./connection";
import { ANSWER_MS, postQuestion } from "./http";
import { type Job, JOBS } from "./jobs";
import type { Tariff } from "./models";
import { buildRequest, type Model } from "./request";
import { strictSchema } from "./schema";
import { judge, parseResult, type Verdict } from "./verdict";

/**
 * What a feature asks. The model, the privacy demands and the limits are not here: the door adds them, so that no question
 * can go out without them. A new `promptVersion` for every change of the instructions or the schema.
 * `shared`: the part of the input that is the same in many questions of a run. It stands first, so that it can be cached.
 */
export type Question<T> = { job: Job; promptVersion: number; schema: z.ZodType<T>; instructions: string; shared?: string; input: string };
/** Who asks. A step names itself and its unit, so that after a restart it gets the answer it paid for. */
export type Asker = { signal?: AbortSignal } & (
  | { siteId: string | null; runStepId: string; unit: string; trying?: undefined }
  | { siteId: string | null; runStepId?: undefined; unit?: undefined; trying?: undefined }
  /** `trying`: a model that is only being checked. What it is told pauses and holds nobody else. */
  | { siteId: null; runStepId?: undefined; unit?: undefined; trying: Model }
);
/** `result` is what the model proposed, in the demanded shape. Its text is as little to be trusted as the page it read. */
export type Reading<T> = { callId: string; rawResponseId: string | null; result: T; model: string; modelReturned: string; promptVersion: number; answeredAt: Date; reused: boolean };
type Call = typeof modelCall.$inferSelect;

/** After this nobody holds a request any more: its process is gone. */
const DEAD_CALL_MS = ANSWER_MS + 30_000;
/** Requests for one question, whatever the reason; and how often it is repeated because the answer was no good. */
const TRIES = 3;
/** The longest wait for one question, all repetitions together. Longer ones give the worker back. */
const PATIENCE_MS = 60_000;
/** How often a question that waits for the money of others under way looks whether there is room. */
const ROOM_MS = 1000;
/** A provider that asks for more is asked again after this. */
const LONGEST_RETRY_MS = 24 * 60 * 60_000;
/** Somebody waits at the form for the tiny question. */
const CHECK_MS = 45_000;
const NO_GOOD = ["wrong_shape", "model_refused"];
/** Refusals that say nothing about the question: it is asked again once their cause is gone. */
const NOT_COUNTED = ["credits_in_flight", "key_refused", "key_limit", "guardrail_budget", "workspace_budget", "no_credits", "access_refused", "no_private_provider", "model_changed"];
const REPEATED = ["not_sent", "too_many", "provider_error", "answer_cut", ...NO_GOOD];

const troubled = (kind: StepError["kind"], code: string) => new StepError(kind, code, PROVIDER);

/** What the requests made so far mean for the next one. Read from the stored rows alone, so a restart changes nothing. */
function standing(calls: Call[], askKey: string): { answered: Call } | { attempt: number; moreRoom: boolean } {
  if (calls.some((call) => call.askKey !== askKey)) throw troubled("final", "unit_reused");
  const answered = calls.find(({ state }) => state === "done");
  if (answered) return { answered };
  if (calls.some(({ state }) => state === "sending")) throw troubled("later", "in_queue");
  if (calls.some(({ state }) => state === "unknown")) throw troubled("unit", "outcome_unknown");
  const counted = calls.filter(({ code }) => !NOT_COUNTED.includes(code!));
  const last = counted.at(-1)?.code;
  const times = (codes: string[]) => counted.filter(({ code }) => codes.includes(code!)).length;
  if (last && (!REPEATED.includes(last) || counted.length >= TRIES || times(NO_GOOD) > 1 || times(["answer_cut"]) > 1)) throw troubled("unit", last);
  return { attempt: calls.length + 1, moreRoom: times(["answer_cut"]) > 0 };
}

/** The key and the model of a job. Nothing is asked without them or while the provider is paused. */
async function openDoor(job: keyof typeof JOBS, trying?: Model) {
  const { key, reading, writing } = await current();
  if (!key) {
    if (trying) throw troubled("final", "not_connected");
    return stopProvider(PROVIDER, "not_connected");
  }
  const model = trying ?? (JOBS[job].model === "writing" ? (writing ?? reading) : reading);
  if (!model) return stopProvider(PROVIDER, "model_not_chosen");
  const passing = trying ? [...CAUSES, ...ABOUT_SAVED_MODEL] : CAUSES;
  const paused = (await pausedProviders()).find(({ provider, code }) => provider === PROVIDER && !passing.includes(code));
  if (paused) throw troubled(trying ? "final" : "provider", paused.code);
  return { key, model };
}
/** Reasons that a saved setting takes away by itself. */
const CAUSES = ["not_connected", "model_not_chosen"];
/** Pauses that end with another model, so they must not stand in the way of checking one. */
const ABOUT_SAVED_MODEL = ["no_private_provider", "model_changed"];

/**
 * Asks the model of the job and gives a checked result or a StepError. A passing trouble is repeated here, so no `retry`
 * leaves this function: the run would repeat it once more.
 */
export async function ask<T>(question: Question<T>, asker: Asker): Promise<Reading<T>> {
  const { job, promptVersion, schema, instructions } = question;
  const shape = strictSchema(schema);
  const [input, shared] = [clean(question.input), question.shared === undefined ? undefined : clean(question.shared)];
  if (input.length + (shared?.length ?? 0) > JOBS[job].input) throw troubled("unit", "input_too_long");
  const askKey = createHash("sha256").update(JSON.stringify([job, promptVersion, instructions, input, shape, ...(shared === undefined ? [] : [shared])])).digest("base64url");
  const unit = asker.runStepId !== undefined ? { runStepId: asker.runStepId, unit: asker.unit } : null;
  let calls = unit ? await callsOf(unit) : [];
  let patience = PATIENCE_MS;
  let told: { at: Date; code: string } | null = null;
  for (;;) {
    asker.signal?.throwIfAborted();
    const next = standing(calls, askKey);
    if ("answered" in next) return stored(next.answered, schema);
    const { key, model } = await openDoor(job, asker.trying);
    const held = asker.trying ? told : await heldUntil();
    told = null;
    if (held) {
      const wait = held.at.getTime() - Date.now();
      if (wait > patience) throw troubled("later", held.code);
      patience -= Math.max(wait, 0);
      await pause(Math.max(wait, 0), undefined, { signal: asker.signal });
      continue;
    }
    const of = unit ? await runOf(unit.runStepId) : undefined;
    // Otherwise the refusal is about a key or a model that somebody has replaced meanwhile.
    const pauseFor = async (code: string) => {
      const now = await openDoor(job);
      if (now.key === key && isDeepStrictEqual(now.model, model)) await stopProvider(PROVIDER, code);
    };
    const requestWith = (mark: string) => buildRequest({ job, model, schema: shape, instructions, shared, input, mark, session: of?.id, moreRoom: next.moreRoom });
    let money: Money | undefined;
    if (of) {
      const prices = await pricesOf(model.id);
      if (prices === "unreadable") throw troubled("later", "price_unknown");
      if (prices === "gone") {
        await pauseFor("no_private_provider");
        continue;
      }
      money = { runId: of.id, most: mostOf(requestWith(of.mark), prices), prices };
    }
    const reserved = await reserve({ job, promptVersion, modelAsked: model.id, siteId: asker.siteId, ...unit, attempt: next.attempt, askKey }, money);
    if (reserved === "no_room") {
      if (patience < ROOM_MS) throw troubled("later", "in_queue");
      patience -= ROOM_MS;
      await pause(ROOM_MS, undefined, { signal: asker.signal });
      continue;
    }
    if (!reserved) throw troubled("later", "in_queue");
    const { call, verdict, result, waitMs } = await sendCall(reserved, { key, model, request: requestWith(of?.mark ?? reserved.id), schema, holds: !asker.trying });
    if (call.askKey === null) throw troubled("final", "site_gone");
    // Only what is stored as an answer is given: another process may have ended the request meanwhile.
    if (result && call.state === "done") return { ...about(call), result: result.result, reused: false };
    if (verdict.next === "pause") {
      if (asker.trying) throw troubled("final", verdict.code!);
      await pauseFor(verdict.code!);
    }
    if (waitMs !== null) told = { at: new Date(Date.now() + waitMs), code: verdict.code! };
    calls = unit ? await callsOf(unit) : [...calls, call];
  }
}

/** Without a character that PostgreSQL and some providers refuse. */
const clean = (text: string) => text.replaceAll("\0", "").toWellFormed();
/** One mark for the whole run, or no two of its requests would begin the same. */
const runOf = async (runStepId: string) => (await db.select({ id: run.id, mark: run.requestMark }).from(runStep).innerJoin(run, eq(run.id, runStep.runId)).where(eq(runStep.id, runStepId)))[0];
const callsOf = ({ runStepId, unit }: { runStepId: string; unit: string }) => db.select().from(modelCall).where(and(eq(modelCall.runStepId, runStepId), eq(modelCall.unit, unit))).orderBy(asc(modelCall.attempt));
const about = (call: Call) => ({ callId: call.id, rawResponseId: call.rawResponseId, model: call.modelAsked, modelReturned: call.modelReturned!, promptVersion: call.promptVersion, answeredAt: call.settledAt! });

/** The answer a unit already has. */
async function stored<T>(call: Call, schema: z.ZodType<T>): Promise<Reading<T>> {
  const json = await readRaw(call.rawResponseId, 50 * 1024 * 1024);
  if (!json) throw troubled("unit", "raw_answer_gone");
  const { answer } = judge({ httpStatus: 200, headers: {}, json }, { id: call.modelAsked, canonical: call.modelReturned! }, Infinity);
  const result = parseResult(answer?.content ?? null, schema);
  if (!result) throw troubled("unit", "wrong_shape");
  return { ...about(call), result: result.result, reused: true };
}

/** Until when the provider asked everybody to wait. */
async function heldUntil() {
  // What an earlier key or model was told says nothing about the ones saved since.
  const saved = sql`coalesce((select ${appSetting.updatedAt} from ${appSetting} where ${appSetting.name} = ${PROVIDER}), '-infinity')`;
  const [row] = await db.select({ at: modelCall.retryAt, code: modelCall.code }).from(modelCall).where(and(gt(modelCall.retryAt, new Date()), gt(modelCall.createdAt, saved))).orderBy(desc(modelCall.retryAt)).limit(1);
  return row && { at: row.at!, code: row.code! };
}

/** The most a request may cost, and the run that pays for it. */
type Money = { runId: string; most: number; prices: Tariff[] };
/** Stores a request before it is sent, with its money. Nothing when another process has just stored the same one; `no_room` while others hold the money. */
const reserve = (values: typeof modelCall.$inferInsert, money?: Money) =>
  withoutQueryValues(
    db.transaction(async (tx) => {
      if (values.siteId) {
        const [found] = await tx.select({ id: site.id }).from(site).where(eq(site.id, values.siteId)).for("key share");
        if (!found) throw troubled("final", "site_gone");
      }
      if (money) {
        const room = await roomFor(tx, money.runId, money.most, money.prices);
        // Names the provider without pausing it: only this run waits, until an admin raises its limit.
        if (room === "never") throw troubled("provider", AT_LIMIT);
        if (room === "later") return "no_room";
      }
      const [call] = await tx.insert(modelCall).values({ ...values, reserved: money && String(money.most) }).onConflictDoNothing().returning();
      return call as Call | undefined;
    }),
  );

type Sent<T> = { key: string; model: Model; request: ReturnType<typeof buildRequest>; schema: z.ZodType<T>; /** Whether what it is told to wait for holds everybody. */ holds: boolean };

/** Sends one stored request and stores how it ended. The worker's stop does not cut it off: it is already paid. */
async function sendCall<T>(reserved: Call, { key, model, request, schema, holds }: Sent<T>): Promise<{ call: Call; verdict: Verdict; result: { result: T } | null; waitMs: number | null }> {
  const startedAt = Date.now();
  let verdict: Verdict;
  let raw: { packed: Buffer; bytes: number } | undefined;
  let result: { result: T } | null = null;
  let statusCode: number | null = null;
  try {
    const received = await postQuestion(key, request, reserved.job === "check" ? CHECK_MS : undefined);
    statusCode = received.httpStatus;
    verdict = judge(received, model, request.max_tokens);
    if (verdict.evidence) raw = received;
    if (verdict.state === "done") {
      result = parseResult(verdict.answer!.content, schema);
      if (!result) verdict = { ...verdict, state: "failed", code: "wrong_shape", next: "again" };
    }
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    verdict = !error.sent ? { state: "released", code: "not_sent", next: "wait" } : error.code === "no_answer" ? { state: "unknown", code: "outcome_unknown", next: "end" } : { state: "failed", code: error.code, next: "end" };
  }
  // Without a time from the provider: longer after every try, with a random part, so that not everybody comes back at once.
  const waitMs = verdict.next === "wait" ? Math.min(Math.max(verdict.retryAfterMs ?? 1000 * 2 ** Math.min(reserved.attempt, 5) * (0.5 + Math.random()), 1000), LONGEST_RETRY_MS) : null;
  const call = await settle(reserved.id, { state: verdict.state, code: verdict.code, statusCode, retryAt: waitMs === null || !holds ? null : new Date(Date.now() + waitMs), durationMs: Date.now() - startedAt }, verdict, raw);
  return { call, verdict, result, waitMs };
}

type Ending = Partial<Pick<Call, "state" | "code" | "statusCode" | "retryAt" | "durationMs">>;
const settle = (id: string, ending: Ending, { answer }: Partial<Verdict> = {}, raw?: { packed: Buffer; bytes: number }): Promise<Call> =>
  untilStored(async (tx) => {
    // The site first, as everywhere: a removal of it at the same time waits instead of blocking both.
    await tx.execute(sql`select 1 from ${site} where id = (select site_id from ${modelCall} where ${modelCall.id} = ${id}) for key share`);
    const [before] = await tx.select().from(modelCall).where(eq(modelCall.id, id)).for("update");
    if (before.settledAt) return before;
    // Nothing of a removed site is stored any more; what it cost is.
    const removed = before.askKey === null;
    const [kept] = raw && !removed ? await tx.insert(rawResponse).values({ siteId: before.siteId, body: raw.packed, bytes: raw.bytes }).returning({ id: rawResponse.id }) : [];
    const cost = answer?.cost ?? (ending.state === "released" ? 0 : null);
    const [after] = await tx
      .update(modelCall)
      .set({ ...ending, modelReturned: answer?.model, provider: answer?.provider, generationId: removed ? null : answer?.id, tokensIn: answer?.tokensIn, tokensOut: answer?.tokensOut, tokensReasoning: answer?.tokensReasoning, tokensCached: answer?.tokensCached, tokensCacheWrite: answer?.tokensCacheWrite, cost: cost === null ? null : String(cost), rawResponseId: kept?.id ?? null, settledAt: new Date() })
      .where(eq(modelCall.id, id))
      .returning();
    return after;
  });

export type ModelCheck = { ok: true } | { ok: false; code: string };

const READY = z.object({ ok: z.literal(true) });
/** The tiny question that proves the key, the model and the privacy demands together. Paid, asked once, and pauses nothing. */
export async function checkModel(key: string, model: Model): Promise<ModelCheck> {
  const reserved = (await reserve({ job: "check", promptVersion: 1, modelAsked: model.id, siteId: null, attempt: 1, askKey: randomUUID() })) as Call;
  const request = buildRequest({ job: "check", model, schema: strictSchema(READY), instructions: "Set `ok` to true when the data is the word ready.", input: "ready", mark: reserved.id, moreRoom: false });
  const { verdict } = await sendCall(reserved, { key, model, request, schema: READY, holds: false });
  return verdict.state === "done" ? { ok: true } : { ok: false, code: verdict.code! };
}

/** The worker's round: requests whose process died, and pauses whose cause is gone although nobody pressed anything. */
export async function endDeadCalls(now = new Date()) {
  const dead = await db.select({ id: modelCall.id }).from(modelCall).where(and(eq(modelCall.state, "sending"), lt(modelCall.createdAt, new Date(now.getTime() - DEAD_CALL_MS))));
  for (const { id } of dead) await settle(id, { state: "unknown", code: "outcome_unknown" });
  const { key, reading } = await current();
  const gone = [key && "not_connected", key && reading && "model_not_chosen"].filter((code) => typeof code === "string");
  if (gone.length) await db.delete(providerError).where(and(eq(providerError.provider, PROVIDER), inArray(providerError.code, gone)));
}

export const monthCosts = (now?: Date) => costsOf(modelCall, now);
export const runCost = (runId: string) => runCostOf(modelCall, runId);
