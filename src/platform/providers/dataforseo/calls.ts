import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { and, count, desc, eq, gt, gte, inArray, ne, sql } from "drizzle-orm";
import { isUniqueViolation } from "@/platform/auth/access";
import { db, type Tx, withoutQueryValues } from "@/platform/db/client";
import { type CallMode, type CallState, providerCall, rawResponse, site } from "@/platform/db/schema";
import { pauseProvider, pausedProviders } from "@/platform/providers/errors";
import { StepError } from "@/platform/runs/steps";
import { currentLogin } from "./credentials";
import { encodeQuestion, type Endpoint, endpoint as endpointOf, type EndpointName, type Question } from "./endpoints";
import { LIMITS, LIVE_MS, type Received, send, TransportError } from "./http";
import { checkWebsites } from "./targets";
import { judge, openAnswer, type Task, type Verdict } from "./verdict";

export const PROVIDER = "dataforseo";
/** Who asks. A step names itself and its unit, so that after a restart it gets the answer it paid for. */
export type Asker = { siteId: string | null; runStepId?: string; unit?: string; signal?: AbortSignal };
export type Call = typeof providerCall.$inferSelect;

type About<K extends EndpointName> = {
  callId: string;
  rawResponseId: string | null;
  endpoint: K;
  parameters: Record<string, unknown>;
  /** When the provider read it. Null when it does not say. */
  readAt: Date | null;
  /** Given from the store, so it cost nothing now. */
  reused: boolean;
  /** `echo`: the provider only repeated our parameters, which proves nothing. */
  confirmed: "result" | "echo" | "none";
};
/** An empty answer has a reason and nothing to count, so that "no data" cannot be read as zero. */
export type Answer<K extends EndpointName = EndpointName> = About<K> & ({ state: "done" | "partial"; result: unknown[] } | { state: "empty"; reason: string });

/** A provider allows 30 requests at once; the rest is for collecting orders and checks. */
const AT_ONCE = 25;
/** After this nobody holds an immediate call any more: its process is gone. */
export const DEAD_CALL_MS = LIVE_MS + 30_000;
/** How often one unit is asked when the provider did not take the question or failed without charging. */
const TRIES = 3;
const FAILED_TRIES = ["provider_error", "model_timeout", "not_sent", "not_taken"];
const LIMITER_LOCK = 7_310_002;

const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : typeof value === "string" ? value.normalize("NFC") : value;
const keyOf = (name: string, params: unknown) => createHash("sha256").update(JSON.stringify([name, sorted(params)])).digest("base64url");

/** Checks the parameters. A wrong one is our mistake, found before anything is paid. */
export async function prepare(question: Question, asker: Asker) {
  const endpoint = endpointOf(question.endpoint);
  const parsed = endpoint.params.safeParse(question.params);
  if (!parsed.success) throw new StepError("unit", "request_refused");
  const params = parsed.data as Record<string, unknown>;
  const siteId = endpoint.list ? null : asker.siteId;
  await checkWebsites(endpoint, params, siteId);
  return { name: question.endpoint, endpoint, params, siteId, askKey: keyOf(question.endpoint, params), rhythm: question.rhythm, repeat: "repeat" in question ? question.repeat : 1 };
}
export type Prepared = Awaited<ReturnType<typeof prepare>>;

/** Nothing is asked while the provider is paused; without credentials it is, until some are saved. */
export async function openDoor() {
  const login = await currentLogin();
  if (!login) await stop("not_connected");
  const paused = (await pausedProviders()).find(({ provider, code }) => provider === PROVIDER && code !== "not_connected");
  if (paused) throw new StepError("provider", paused.code, PROVIDER);
  return login!;
}

export async function stop(code: string): Promise<never> {
  await pauseProvider(PROVIDER, code);
  throw new StepError("provider", code, PROVIDER);
}

const DAY_MS = 86_400_000;
/** From when an answer is fresh: today where the site is, or the last 7 days. */
async function freshSince(tx: Tx, { rhythm, endpoint, siteId }: Prepared): Promise<Date | null> {
  if (rhythm === "always_new") return null;
  if (rhythm === "monthly") return new Date(Date.now() - 7 * DAY_MS);
  if (endpoint.list || !siteId) return new Date(Date.now() - DAY_MS);
  const [row] = await tx.select({ since: sql`date_trunc('day', now() at time zone ${site.timeZone}) at time zone ${site.timeZone}`.mapWith(providerCall.createdAt) }).from(site).where(eq(site.id, siteId));
  if (!row) throw new StepError("final", "site_gone");
  return row.since;
}

const ofUnit = ({ runStepId, unit }: Asker, repeat: number) => (runStepId && unit !== undefined ? and(eq(providerCall.runStepId, runStepId), eq(providerCall.unit, unit), eq(providerCall.repeat, repeat)) : null);

/** The unit's own call, or a fresh or open one of the same question that it may share. */
export async function findCall(tx: Tx, ask: Prepared, asker: Asker): Promise<Call | null> {
  const mine = ofUnit(asker, ask.repeat);
  if (mine) {
    const [own] = await tx.select().from(providerCall).where(and(mine, ne(providerCall.state, "released")));
    if (own && own.askKey !== ask.askKey) throw new StepError("final", "unit_reused");
    if (own) return own;
  }
  const since = await freshSince(tx, ask);
  if (!since) return null;
  const same = and(ask.siteId ? eq(providerCall.siteId, ask.siteId) : sql`${providerCall.siteId} is null`, eq(providerCall.askKey, ask.askKey));
  const [fresh] = await tx.select().from(providerCall).where(and(same, inArray(providerCall.state, ["done", "empty"]), gte(providerCall.readAt, since))).orderBy(desc(providerCall.readAt)).limit(1);
  return fresh ?? null;
}

const openOne = async (tx: Tx, ask: Prepared, mode: CallMode) =>
  ask.rhythm === "always_new"
    ? undefined
    : (await tx.select().from(providerCall).where(and(ask.siteId ? eq(providerCall.siteId, ask.siteId) : sql`${providerCall.siteId} is null`, eq(providerCall.askKey, ask.askKey), eq(providerCall.mode, mode), eq(providerCall.shared, true), inArray(providerCall.state, ["sending", "ordered"]))))[0];

/** A unit that was not taken this often has failed, with the reason of the last try. */
export async function checkTries(tx: Tx, ask: Prepared, asker: Asker) {
  const mine = ofUnit(asker, ask.repeat);
  const tried = mine ? await tx.select({ code: providerCall.code }).from(providerCall).where(and(mine, inArray(providerCall.code, FAILED_TRIES))).orderBy(desc(providerCall.createdAt)) : [];
  if (tried.length >= TRIES) throw new StepError("unit", tried[0].code!);
}

/** Takes the place of a new call before it is sent, or gives the one that already answers or will answer. */
export async function reserve(ask: Prepared, asker: Asker, mode: CallMode): Promise<{ call: Call; isNew: boolean } | "busy"> {
  try {
    return await withoutQueryValuesIn(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LIMITER_LOCK})`);
      // The one under way first: looked for second, it could end between the two looks, be in neither and be paid again.
      const open = await openOne(tx, ask, mode);
      const found = (await findCall(tx, ask, asker)) ?? open;
      if (found) return { call: found, isNew: false };
      await checkTries(tx, ask, asker);
      if (mode === "live") {
        const [{ sending }] = await tx.select({ sending: count() }).from(providerCall).where(and(eq(providerCall.mode, "live"), eq(providerCall.state, "sending"), gt(providerCall.createdAt, new Date(Date.now() - DEAD_CALL_MS))));
        if (sending >= AT_ONCE) return "busy";
      }
      const p = ask.params as { location_code?: number; language_code?: string; device?: string };
      const [call] = await tx
        .insert(providerCall)
        .values({ endpoint: ask.name, mode, siteId: ask.siteId, runStepId: asker.runStepId, unit: asker.unit, repeat: ask.repeat, askKey: ask.askKey, shared: ask.rhythm !== "always_new", parameters: ask.params, askedLocation: p.location_code, askedLanguage: p.language_code, askedDevice: p.device })
        .returning();
      return { call, isNew: true };
    });
  } catch (error) {
    // Another one took it between two looks; the next look finds it.
    if (isUniqueViolation(error)) return "busy";
    throw error;
  }
}

/** Postgres's code stays on the error, the bound values do not. */
async function withoutQueryValuesIn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(work);
  } catch (error) {
    if (error instanceof StepError || isUniqueViolation(error)) throw error;
    return withoutQueryValues(Promise.reject(error));
  }
}

export type Ending = { state: CallState; code?: string | null; statusCode?: number | null; cost?: number; taskId?: string; returnedLocation?: number | null; returnedLanguage?: string | null; readAt?: Date | null; durationMs?: number };

/**
 * Stores how a call ended, with the raw answer, in one transaction. What was paid for is in memory only until then, so a
 * database that is away for a moment is waited for.
 */
export async function settle(call: Pick<Call, "id">, { cost, ...ending }: Ending, raw?: Pick<Received, "packed" | "bytes">): Promise<Call> {
  for (let tried = 1; ; tried++) {
    try {
      return await withoutQueryValuesIn(async (tx) => {
        const [before] = await tx.select().from(providerCall).where(eq(providerCall.id, call.id)).for("update");
        if (before.settledAt) return before;
        const open = ending.state === "ordered" || ending.state === "sending";
        // Nothing of a removed site is stored any more; what it cost is.
        const keep = raw && before.askKey !== null;
        const [stored] = keep ? await tx.insert(rawResponse).values({ siteId: before.siteId, body: raw.packed, bytes: raw.bytes }).returning({ id: rawResponse.id }) : [];
        const answered = ["done", "partial", "empty"].includes(ending.state);
        const [after] = await tx
          .update(providerCall)
          .set({
            ...ending,
            // Without the provider's own time it is the time of asking: never later than the reading, so never too fresh.
            readAt: ending.readAt ?? (answered ? before.createdAt : null),
            ...(cost !== undefined && { cost: String(cost) }),
            rawResponseId: stored?.id ?? null,
            settledAt: open ? null : new Date(),
          })
          .where(eq(providerCall.id, call.id))
          .returning();
        return after;
      });
    } catch (error) {
      if (tried >= 6) throw error;
      await pause(500 * 2 ** tried);
    }
  }
}

/** How a finished task ends its call. */
export const endingOf = (verdict: Verdict, task: Task): Ending => ({
  state: verdict.state as CallState,
  code: verdict.code,
  statusCode: verdict.statusCode,
  returnedLocation: verdict.returnedLocation,
  returnedLanguage: verdict.returnedLanguage,
  readAt: verdict.readAt,
  cost: task.cost,
});

const unpack = promisify(gunzip);

/** The answer a settled call holds. One that failed or came from a wrong place cannot be had. */
export async function answerOf<K extends EndpointName>(call: Call, reused: boolean): Promise<Answer<K>> {
  const about = { callId: call.id, rawResponseId: call.rawResponseId, endpoint: call.endpoint as K, parameters: call.parameters ?? {}, readAt: call.readAt, reused, confirmed: endpointOf(call.endpoint).confirms };
  if (call.state === "empty") return { ...about, confirmed: about.confirmed === "result" && call.returnedLocation === null ? "echo" : about.confirmed, state: "empty", reason: call.code ?? "no_results" };
  if (call.state !== "done" && call.state !== "partial") throw new StepError("unit", call.code ?? (call.state === "unknown" ? "outcome_unknown" : call.state));
  const [raw] = call.rawResponseId ? await db.select({ body: rawResponse.body }).from(rawResponse).where(eq(rawResponse.id, call.rawResponseId)) : [];
  if (!raw) throw new StepError("unit", "raw_answer_gone");
  const opened = openAnswer({ httpStatus: 200, json: JSON.parse((await unpack(raw.body, { maxOutputLength: LIMITS.unpacked })).toString("utf8")) });
  const task = "tasks" in opened ? opened.tasks[0] : undefined;
  return { ...about, state: call.state, result: task?.result ?? [] };
}

/** An answer stored before, to compute something from it again. */
export async function storedAnswer(callId: string): Promise<Answer> {
  const [call] = await db.select().from(providerCall).where(eq(providerCall.id, callId));
  if (!call) throw new StepError("unit", "raw_answer_gone");
  return answerOf(call, true);
}

/** What goes to the provider: `{x}` of the path taken out, the question encoded, our tag added. */
export function toSend(endpoint: Endpoint, params: Record<string, unknown>, tag: string, path = "") {
  const body: Record<string, unknown> = { ...params };
  const filled = path.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = encodeURIComponent(String(params[name]));
    delete body[name];
    return value;
  });
  if (endpoint.encoded) body.keyword = encodeQuestion(params.keyword as string);
  return { path: filled, body: { ...body, tag } };
}

/** An immediate call, for what a person waits for. Paid once: an equal one under way or a fresh answer is shared. */
export async function askNow<K extends EndpointName>(question: Question<K>, asker: Asker): Promise<Answer<K>> {
  const ask = await prepare(question as Question, asker);
  if (!ask.endpoint.live) throw new Error(`${ask.name} has no immediate call`);
  if (ask.endpoint.supported) {
    const { list, allows } = ask.endpoint.supported(ask.params);
    const places = await askNow<EndpointName>({ ...list, rhythm: "daily" }, { siteId: null, signal: asker.signal });
    if (places.state !== "done" || !allows(places.result)) throw new StepError("unit", "not_supported");
  }
  const deadline = Date.now() + DEAD_CALL_MS;
  for (;;) {
    asker.signal?.throwIfAborted();
    const reserved = await reserve(ask, asker, "live");
    if (reserved !== "busy" && reserved.isNew) return answerOf<K>(await sendCall(reserved.call, ask), false);
    if (reserved !== "busy") {
      const own = reserved.call.runStepId === asker.runStepId && reserved.call.unit === asker.unit && asker.runStepId !== undefined;
      if (reserved.call.settledAt) return answerOf<K>(reserved.call, !own);
      // The process that sent it is gone, and so is what it got.
      if (reserved.call.mode === "live" && Date.now() - reserved.call.createdAt.getTime() > DEAD_CALL_MS) await settle(reserved.call, { state: "unknown", code: "outcome_unknown" });
    }
    if (Date.now() > deadline) throw new StepError("later", "too_many");
    await pause(reserved === "busy" ? 1000 : 400, undefined, { signal: asker.signal });
  }
}

/** Sends one reserved call and stores how it ended. The worker's stop does not cut it off: the answer is already paid. */
async function sendCall(call: Call, { endpoint, params }: Prepared): Promise<Call> {
  const startedAt = Date.now();
  const spent = () => ({ durationMs: Date.now() - startedAt });
  let login;
  try {
    login = await openDoor();
  } catch (error) {
    await settle(call, { state: "released", code: error instanceof StepError ? error.code : "not_sent", cost: 0 });
    throw error;
  }
  const { path, method } = endpoint.live!;
  const { path: filled, body } = toSend(endpoint, params, call.id, path);
  let received: Received;
  try {
    received = await send(login, filled, { method, body: method === "POST" ? [body] : undefined, timeoutMs: LIVE_MS });
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    if (error.sent) return settle(call, error.code === "no_answer" ? { state: "unknown", code: "outcome_unknown", ...spent() } : { state: "failed", code: error.code, ...spent() });
    await settle(call, { state: "released", code: "not_sent", cost: 0, ...spent() });
    throw new StepError("retry", "not_sent");
  }
  const opened = openAnswer(received);
  if (!("tasks" in opened) || !opened.tasks[0]) {
    const { meaning, code, statusCode } = "tasks" in opened ? { meaning: "unknown" as const, code: "not_understood", statusCode: null } : opened;
    // Refused as a whole, before any task: nothing was charged. Anything not understood may have been.
    if (meaning === "unknown") return settle(call, { state: "failed", code, statusCode, ...spent() }, received);
    await settle(call, { state: meaning === "ours" || meaning === "inactive" ? "failed" : "released", code, statusCode, cost: 0, ...spent() });
    return refuse(meaning, code, login);
  }
  const [task] = opened.tasks;
  const verdict = judge(task, { endpoint, parameters: params });
  if (verdict.state === "queued") return settle(call, { state: "failed", code: "not_understood", statusCode: verdict.statusCode, cost: task.cost, ...spent() }, received);
  const settled = await settle(call, { ...endingOf(verdict, task), taskId: task.id, ...spent() }, received);
  if (verdict.state === "released" || verdict.meaning === "stopped") return refuse(verdict.meaning, verdict.code!, login);
  return settled;
}

/** Turns a refusal into what the run does next. Refused credentials that were replaced meanwhile only mean: once more. */
export async function refuse(meaning: Verdict["meaning"], code: string, used: { login: string; password: string }): Promise<never> {
  if (meaning === "stopped") {
    const now = await currentLogin();
    if (code === "credentials_refused" && now && (now.login !== used.login || now.password !== used.password)) throw new StepError("retry", code);
    return stop(code);
  }
  throw new StepError(meaning === "passing" ? "retry" : meaning === "busy" ? "later" : "unit", code);
}
