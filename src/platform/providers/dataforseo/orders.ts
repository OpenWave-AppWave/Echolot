import { and, asc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db, withoutQueryValues } from "@/platform/db/client";
import { providerCall, providerError } from "@/platform/db/schema";
import { noteProviderError } from "@/platform/providers/errors";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { type Answer, answerOf, type Asker, type Call, checkTries, DEAD_CALL_MS, endingOf, findCall, openDoor, prepare, PROVIDER, refuse, reserve, settle, stop, toSend } from "./calls";
import type { Meaning } from "./codes";
import { readBalance } from "./costs";
import { currentLogin } from "./credentials";
import { type Endpoint, endpoint as endpointOf, type EndpointName, ENDPOINTS, type Family, type QueueQuestion } from "./endpoints";
import { type Login, type Received, send, TransportError } from "./http";
import { listTasks } from "./task-list";
import { judge, openAnswer } from "./verdict";

const PER_ORDER = 100;
const HOUR_MS = 3_600_000;
/** The longest a task may stay in the provider's queue. */
const LOST_AFTER_MS = 72 * HOUR_MS;
/** An order whose answer never came is looked up after the first, and may count as not taken after the second. */
const LOOK_UP_AFTER_MS = 2 * 60_000;
const ABSENT_AFTER_MS = 5 * 60_000;
const GIVE_UP_AFTER_MS = HOUR_MS;
/** Why orders were not taken, through no fault of the question. */
const REFUSED = ["not_ordered", "too_many"];
/** How long the provider keeps an answer: until then an order that cannot be asked about is not given up. */
const KEPT_MS = 30 * 24 * HOUR_MS;

type Unit = { unit: string; question: QueueQuestion };
const askerOf = ({ siteId, runStepId, signal }: StepContext, unit: string): Asker => ({ siteId, runStepId, unit, signal });

/** Orders what was not ordered yet. Every order is stored with its tag before it is sent, so this can be called again. */
export async function order(units: Unit[], context: StepContext) {
  // Also when all is ordered: without credentials nothing can be collected, and the step says so.
  const login = await openDoor();
  const own = await db.select({ unit: providerCall.unit, endpoint: providerCall.endpoint, state: providerCall.state, code: providerCall.code, at: providerCall.createdAt }).from(providerCall).where(eq(providerCall.runStepId, context.runStepId)).orderBy(asc(providerCall.createdAt));
  const taken = new Set(own.flatMap(({ unit, state }) => (state === "released" ? [] : [unit])));
  const missing = units.filter(({ unit }) => !taken.has(unit));
  if (!missing.length) return;
  const known = await readBalance(login);
  if (!known.ok) return putOff(known.meaning, known.code, login);
  if (known.balance.amount <= 0) await stop("no_balance");
  let later: StepError | undefined;
  for (const [name, all] of Map.groupBy(missing, ({ question }) => question.endpoint)) {
    const before = own.filter(({ endpoint }) => endpoint === name);
    const refusals = before.slice(before.findLastIndex(({ state }) => state !== "released") + 1).filter(({ code }) => REFUSED.includes(code!));
    try {
      // Every try leaves its rows for good, so after a refusal one question finds out whether orders are taken again.
      await orderAll(name, all, refusals.length ? 1 : PER_ORDER, login, context);
    } catch (error) {
      if (!(error instanceof StepError) || error.kind !== "later") throw error;
      // Only these questions end, each with the reason: what is ordered already is paid, and another endpoint may work.
      const tookSome = (await db.$count(providerCall, and(eq(providerCall.runStepId, context.runStepId), eq(providerCall.endpoint, name), ne(providerCall.state, "released")))) > before.filter(({ state }) => state !== "released").length;
      if (!tookSome && Date.now() - unbroken(refusals.map(({ at }) => at)) > LOST_AFTER_MS) for (const { call } of await takePlaces(all, context)) await settle(call, { state: "failed", code: error.code, cost: 0 });
      else later ??= error;
    }
  }
  if (later) throw later;
}

/** Since when orders are refused look after look. A gap, such as a pause or a worker that was off, starts the count again. */
function unbroken(refusals: Date[]) {
  let since = Date.now();
  for (const at of refusals.toReversed()) {
    if (since - at.getTime() > HOUR_MS) break;
    since = at.getTime();
  }
  return since;
}

async function orderAll(name: string, all: Unit[], first: number, login: Login, context: StepContext) {
  let size = first;
  for (let i = 0; i < all.length; ) {
    context.signal.throwIfAborted();
    // Taken just before they are sent: a set that waited for the others would look lost to the collector.
    const batch = await takePlaces(all.slice(i, i + size), context);
    i += size;
    if (!batch.length) continue;
    await place(endpointOf(name), batch, login);
    size = PER_ORDER;
  }
}

type Batch = { call: Call; params: Record<string, unknown> }[];

async function takePlaces(units: Unit[], context: StepContext) {
  const batch: Batch = [];
  for (const { unit, question } of units) {
    const asker = askerOf(context, unit);
    try {
      const ask = await prepare(question, asker);
      const taken = await reserve(ask, asker, "queue");
      if (taken !== "busy" && taken.isNew) batch.push({ call: taken.call, params: ask.params });
    } catch (error) {
      // This question says why when its turn to be taken comes; the others are ordered.
      if (!(error instanceof StepError) || error.kind !== "unit") throw error;
    }
  }
  return batch;
}

/** What may pass by itself is asked at the next look, not at once: a short outage must not use up every try. */
async function putOff(meaning: Meaning, code: string, login: Login): Promise<never> {
  if (meaning === "stopped") return refuse(meaning, code, login);
  await noteProviderError(PROVIDER, code);
  throw new StepError("later", code);
}

async function place(endpoint: Endpoint, batch: Batch, login: Login) {
  const release = async (code: string) => {
    for (const { call } of batch) await settle(call, { state: "released", code, cost: 0 });
  };
  let received: Received;
  try {
    received = await send(login, endpoint.queue!.post, { method: "POST", body: batch.map(({ call, params }) => toSend(endpoint, params, call.id).body) });
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    // Sent, and nobody knows what became of it: the collector looks every one up by its tag.
    if (error.sent) return;
    await release("not_ordered");
    return putOff("passing", "not_sent", login);
  }
  const opened = openAnswer(received);
  if (!("tasks" in opened)) {
    if (opened.meaning === "unknown") return;
    if (opened.meaning === "ours" || opened.meaning === "inactive") {
      // Each question of this batch says so when its turn to be taken comes; other batches go on.
      for (const { call } of batch) await settle(call, { state: "failed", code: opened.code, statusCode: opened.statusCode, cost: 0 });
      return;
    }
    await release("not_ordered");
    return putOff(opened.meaning, opened.code, login);
  }
  let refusal: (() => Promise<never>) | undefined;
  for (const task of opened.tasks) {
    const call = batch.find((one) => one.call.id === task.data?.tag)?.call;
    if (!call) continue;
    const verdict = judge(task, null);
    if (verdict.state === "queued" && task.id) await settle(call, { state: "ordered", taskId: task.id, statusCode: task.status_code, cost: task.cost });
    else {
      await settle(call, { ...endingOf(verdict, task), state: verdict.state === "released" ? "released" : "failed", code: verdict.code ?? "not_understood" });
      if (verdict.state === "released") refusal ??= () => putOff(verdict.meaning, verdict.code!, login);
    }
  }
  return refusal?.();
}

/** The answer to one ordered question, or `later` while it is under way. */
export async function take<K extends EndpointName>(question: QueueQuestion, asker: Asker): Promise<Answer<K>> {
  const ask = await prepare(question, asker);
  const call = await db.transaction(async (tx) => {
    const found = await findCall(tx, ask, asker);
    if (!found) await checkTries(tx, ask, asker);
    return found;
  });
  if (call?.settledAt) return answerOf<K>(call, call.runStepId !== asker.runStepId || call.unit !== asker.unit);
  // Ordered and not back, or not ordered because an equal order is under way or this one was not taken: the next look does it.
  throw new StepError("later", "in_queue");
}

/**
 * A whole step that asks through the provider's queue. The only way to make one, so that ordering, waiting and the pause of
 * the provider cannot be forgotten. `questions` must give the same for the same run, by the names of their units.
 * `again` asks the question of the unit a second time, for an answer that came and cannot be used.
 */
export function queueStep<Q extends QueueQuestion>({ key, platform, questions, store }: {
  key: string;
  platform?: string;
  questions: (context: StepContext) => Promise<Record<string, Q>> | Record<string, Q>;
  /** `first` and `again` fail as the call did: `later` while the answer is still out. */
  store: (unit: string, first: () => Promise<Answer<Q["endpoint"]>>, context: StepContext, again: () => Promise<Answer<Q["endpoint"]>>) => Promise<StoreUnit> | StoreUnit;
}): StepDefinition {
  return {
    key,
    platform,
    provider: PROVIDER,
    units: async (context) => Object.keys(await questions(context)),
    async order(units, context) {
      const all = await questions(context);
      await order(units.map((unit) => ({ unit, question: all[unit] })), context);
    },
    async run(unit, context) {
      const question = (await questions(context))[unit];
      return store(unit, () => take<Q["endpoint"]>(question, askerOf(context, unit)), context, async () => {
        const second = `${unit}~2`;
        // Always new: the answer that cannot be used is fresh, and would be shared as the answer to its own repetition.
        const anew = { repeat: 1, ...question, rhythm: "always_new" } as QueueQuestion;
        await order([{ unit: second, question: anew }], context);
        return take<Q["endpoint"]>(anew, askerOf(context, second));
      });
    },
  };
}

/** An endpoint that a later version no longer has is left alone. */
const KNOWN = inArray(providerCall.endpoint, Object.keys(ENDPOINTS));
/** How many answers one round fetches, and how many at once. */
const PER_ROUND = 200;
const AT_ONCE = 5;

/**
 * The worker's round: ends calls whose process died, finds orders whose answer was lost and fetches what is ready. It goes
 * on while the provider is paused for an empty balance, because fetching is free and the answers are paid.
 */
export async function collectOrders(now = new Date()) {
  const before = (ms: number) => new Date(now.getTime() - ms);
  for (const call of await db.select().from(providerCall).where(and(eq(providerCall.mode, "live"), eq(providerCall.state, "sending"), lt(providerCall.createdAt, before(DEAD_CALL_MS))))) await settle(call, { state: "unknown", code: "outcome_unknown" });

  const login = await currentLogin();
  if (!login) return;
  // Credentials came by the environment: nobody pressed anything.
  await db.delete(providerError).where(and(eq(providerError.provider, PROVIDER), eq(providerError.code, "not_connected")));
  const [paused] = await db.select().from(providerError).where(and(eq(providerError.provider, PROVIDER), eq(providerError.code, "credentials_refused"), sql`${providerError.pausedAt} is not null`));
  if (paused) return;

  const lost = await db.select().from(providerCall).where(and(eq(providerCall.mode, "queue"), KNOWN, eq(providerCall.state, "sending"), lt(providerCall.createdAt, before(LOOK_UP_AFTER_MS)))).orderBy(asc(providerCall.createdAt));
  for (const [family, calls] of Map.groupBy(lost, (call) => endpointOf(call.endpoint).family)) await lookUp(login, family, calls, now);

  const ordered = await db.select().from(providerCall).where(and(KNOWN, eq(providerCall.state, "ordered"))).orderBy(sql`${providerCall.checkedAt} asc nulls first`, asc(providerCall.createdAt));
  const ready = new Set<string>();
  for (const name of new Set(ordered.map((call) => call.endpoint))) for (const id of await readyTasks(login, endpointOf(name))) ready.add(id);
  // One that is fetched leaves the list, also when the worker died before storing it, so every order is asked about at times.
  const due = ordered.filter((call) => ready.has(call.taskId!) || (call.checkedAt ?? call.createdAt) < before(15 * 60_000)).slice(0, PER_ROUND);
  for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(
      due.slice(i, i + AT_ONCE).map((call) =>
        // One answer that cannot be stored must not keep the others from coming.
        fetchOrder(login, call, now).catch(async (error: unknown) => {
          console.error(`order not collected: ${error instanceof Error ? error.name : "error"}`);
          await notYet(call, now, "not_understood");
        }),
      ),
    );
}

async function readyTasks(login: Login, endpoint: Endpoint): Promise<string[]> {
  const opened = await send(login, endpoint.queue!.ready).then(openAnswer, () => null);
  return opened && "tasks" in opened ? (opened.tasks[0]?.result ?? []).flatMap((row) => (typeof (row as { id?: unknown })?.id === "string" ? [(row as { id: string }).id] : [])) : [];
}

/**
 * Nothing to store this time. After the limit the order ends, with its cost, so that its run ends too. A trouble that says
 * nothing about this answer may pass, so the answer is given up only when the provider no longer keeps it.
 */
async function notYet(call: Call, now: Date, code: string, limitMs = KEPT_MS, received?: Received) {
  if (now.getTime() - call.createdAt.getTime() > limitMs) await settle(call, { state: "failed", code }, received);
  else await withoutQueryValues(db.update(providerCall).set({ checkedAt: now }).where(and(eq(providerCall.id, call.id), eq(providerCall.state, "ordered"))));
}

async function fetchOrder(login: Login, call: Call, now: Date) {
  const endpoint = endpointOf(call.endpoint);
  let received: Received;
  try {
    received = await send(login, `${endpoint.queue!.get}/${encodeURIComponent(call.taskId!)}`);
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    if (error.code === "too_large") await settle(call, { state: "failed", code: "too_large" });
    else await notYet(call, now, error.code, error.code === "not_understood" ? LOST_AFTER_MS : KEPT_MS);
    return;
  }
  const opened = openAnswer(received);
  if (!("tasks" in opened)) {
    // Fetching needs no balance; anything else that stops it is said on the screens and stops the work.
    if (opened.meaning === "stopped" && opened.code !== "no_balance") await refuse(opened.meaning, opened.code, login).catch((error) => {
      if (!(error instanceof StepError)) throw error;
    });
    // Only an answer that arrived and cannot be read is about this order; a gateway in trouble answers with its own status.
    return notYet(call, now, opened.code, received.httpStatus === 200 && opened.code === "not_understood" ? LOST_AFTER_MS : KEPT_MS, received);
  }
  if (!opened.tasks[0]) return notYet(call, now, "not_understood", LOST_AFTER_MS, received);
  const [task] = opened.tasks;
  // It was charged when it was ordered, whatever the answer repeats: a failure is no reason to pay again.
  const cost = call.cost === null ? task.cost : Number(call.cost);
  const verdict = judge({ ...task, cost }, call.parameters ? { endpoint, parameters: call.parameters } : null);
  const old = now.getTime() - call.createdAt.getTime() > LOST_AFTER_MS;
  if (verdict.state === "queued" || verdict.meaning === "gone") {
    // Lost only once the provider itself, asked after the limit, does not have it.
    if (old || task.status_code === 40403 || task.status_code === 40105) await settle(call, { state: "lost", code: old ? "did_not_come_back" : "task_gone", statusCode: task.status_code });
    else await notYet(call, now, "in_queue");
    return;
  }
  if (verdict.meaning === "stopped" || verdict.meaning === "busy") return notYet(call, now, verdict.code!);
  await settle(call, { ...endingOf(verdict, task), cost }, received);
}

/** Finds orders by their tag. One is free to be ordered again only when the provider's whole list shows our tags and not this one. */
async function lookUp(login: Login, family: Family, calls: Call[], now: Date) {
  const from = new Date(calls[0].createdAt.getTime() - 24 * HOUR_MS);
  const listed = await listTasks(login, family, from, now);
  const byTag = new Map(listed.tasks.flatMap((task) => (task.tag ? [[task.tag, task]] : [])));
  const others = byTag.size ? await db.select({ id: providerCall.id }).from(providerCall).where(and(sql`${providerCall.id}::text in ${[...byTag.keys()].slice(0, 1000)}`, ne(providerCall.state, "sending"))).limit(1) : [];
  for (const call of calls) {
    const found = byTag.get(call.id);
    const age = now.getTime() - call.createdAt.getTime();
    if (found) await settle(call, { state: "ordered", taskId: found.id, cost: found.cost });
    else if (listed.complete && age > ABSENT_AFTER_MS && others.length) await settle(call, { state: "released", code: "not_taken", cost: 0 });
    // Without the whole list nothing is known yet, and a paid answer would be given up.
    else if (age > (listed.complete ? GIVE_UP_AFTER_MS : LOST_AFTER_MS)) await settle(call, { state: "unknown", code: "outcome_unknown" });
  }
}

/**
 * The provider returns or corrects some charges afterwards. Once a day the final cost of the last days is read again, also of
 * calls whose outcome nobody knew.
 */
export async function correctCosts(now = new Date()) {
  const login = await currentLogin();
  if (!login) return;
  const from = new Date(now.getTime() - 3 * 24 * HOUR_MS);
  const recent = await db.selectDistinct({ endpoint: providerCall.endpoint }).from(providerCall).where(and(KNOWN, gte(providerCall.createdAt, from)));
  for (const family of new Set(recent.map(({ endpoint }) => endpointOf(endpoint).family))) {
    const { tasks } = await listTasks(login, family, from, now);
    for (const { id, tag, cost } of tasks) {
      if (cost === undefined) continue;
      const mine = tag && /^[0-9a-f-]{36}$/.test(tag) ? or(eq(providerCall.taskId, id), eq(providerCall.id, tag)) : eq(providerCall.taskId, id);
      await db.update(providerCall).set({ cost: String(cost) }).where(and(mine, or(isNull(providerCall.cost), sql`${providerCall.cost} <> ${String(cost)}::numeric`), inArray(providerCall.state, ["ordered", "done", "partial", "empty", "wrong_place", "unknown", "lost", "failed", "released"])));
    }
  }
}
