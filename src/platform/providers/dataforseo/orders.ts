import { and, asc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { providerCall, providerError } from "@/platform/db/schema";
import { type StepContext, type StepDefinition, StepError, type StoreUnit } from "@/platform/runs/steps";
import { type Answer, answerOf, type Asker, type Call, checkTries, DEAD_CALL_MS, endingOf, findCall, openDoor, prepare, PROVIDER, refuse, reserve, settle, stop, toSend } from "./calls";
import { readBalance } from "./costs";
import { currentLogin } from "./credentials";
import { type Endpoint, endpoint as endpointOf, type EndpointName, type Family, type QueueQuestion } from "./endpoints";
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

type Unit = { unit: string; question: QueueQuestion };
const askerOf = ({ siteId, runStepId, signal }: StepContext, unit: string): Asker => ({ siteId, runStepId, unit, signal });

/** Orders what was not ordered yet. Every order is stored with its tag before it is sent, so this can be called again. */
export async function order(units: Unit[], context: StepContext) {
  const reserved: { call: Call; endpoint: Endpoint; params: Record<string, unknown> }[] = [];
  for (const { unit, question } of units) {
    const asker = askerOf(context, unit);
    try {
      const ask = await prepare(question, asker);
      const taken = await reserve(ask, asker, "queue");
      if (taken !== "busy" && taken.isNew) reserved.push({ call: taken.call, endpoint: ask.endpoint, params: ask.params });
    } catch (error) {
      // This question says why when its turn to be taken comes; the others are ordered.
      if (!(error instanceof StepError) || error.kind !== "unit") throw error;
    }
  }
  const batches = [...Map.groupBy(reserved, ({ endpoint }) => endpoint)].flatMap(([endpoint, all]) => Array.from({ length: Math.ceil(all.length / PER_ORDER) }, (_, i) => ({ endpoint, batch: all.slice(i * PER_ORDER, (i + 1) * PER_ORDER) })));
  for (const [index, { endpoint, batch }] of batches.entries()) {
    try {
      await place(endpoint, batch);
    } catch (error) {
      // None of the rest was sent.
      for (const { call } of batches.slice(index + 1).flatMap(({ batch: rest }) => rest)) await settle(call, { state: "released", code: "not_ordered", cost: 0 });
      throw error;
    }
  }
}

async function place(endpoint: Endpoint, batch: { call: Call; params: Record<string, unknown> }[]) {
  const release = async (code: string) => {
    for (const { call } of batch) await settle(call, { state: "released", code, cost: 0 });
  };
  let login: Login;
  try {
    login = await openDoor();
    const known = await readBalance(login);
    if (known.ok && known.balance.amount <= 0) await stop("no_balance");
  } catch (error) {
    await release(error instanceof StepError ? error.code : "not_ordered");
    throw error;
  }
  let received: Received;
  try {
    received = await send(login, endpoint.queue!.post, { method: "POST", body: batch.map(({ call, params }) => toSend(endpoint, params, call.id).body) });
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    // Sent, and nobody knows what became of it: the collector looks every one up by its tag.
    if (error.sent) return;
    await release("not_sent");
    // Not at once: a network that is away for a moment must not use up every try.
    throw new StepError("later", "not_sent");
  }
  const opened = openAnswer(received);
  if (!("tasks" in opened)) {
    if (opened.meaning === "unknown") return;
    if (opened.meaning === "ours" || opened.meaning === "inactive") for (const { call } of batch) await settle(call, { state: "failed", code: opened.code, statusCode: opened.statusCode, cost: 0 });
    else await release(opened.code);
    return refuse(opened.meaning, opened.code, login);
  }
  let refusal: (() => Promise<never>) | undefined;
  for (const task of opened.tasks) {
    const call = batch.find((one) => one.call.id === task.data?.tag)?.call;
    if (!call) continue;
    const verdict = judge(task, null);
    if (verdict.state === "queued" && task.id) await settle(call, { state: "ordered", taskId: task.id, statusCode: task.status_code, cost: task.cost });
    else {
      await settle(call, { ...endingOf(verdict, task), state: verdict.state === "released" ? "released" : "failed", code: verdict.code ?? "not_understood" });
      if (verdict.state === "released") refusal ??= () => refuse(verdict.meaning, verdict.code!, login);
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
 */
export function queueStep<Q extends QueueQuestion>({ key, platform, questions, store }: {
  key: string;
  platform?: string;
  questions: (context: StepContext) => Promise<Record<string, Q>> | Record<string, Q>;
  store: (unit: string, answer: Answer<Q["endpoint"]>, context: StepContext) => Promise<StoreUnit> | StoreUnit;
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
      return store(unit, await take<Q["endpoint"]>((await questions(context))[unit], askerOf(context, unit)), context);
    },
  };
}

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

  const lost = await db.select().from(providerCall).where(and(eq(providerCall.mode, "queue"), eq(providerCall.state, "sending"), lt(providerCall.createdAt, before(LOOK_UP_AFTER_MS)))).orderBy(asc(providerCall.createdAt));
  for (const [family, calls] of Map.groupBy(lost, (call) => endpointOf(call.endpoint).family)) await lookUp(login, family, calls, now);

  const ordered = await db.select().from(providerCall).where(eq(providerCall.state, "ordered")).orderBy(sql`${providerCall.checkedAt} asc nulls first`, asc(providerCall.createdAt));
  const ready = new Set<string>();
  for (const name of new Set(ordered.map((call) => call.endpoint))) for (const id of await readyTasks(login, endpointOf(name))) ready.add(id);
  // One that is fetched leaves the list, also when the worker died before storing it, so every order is asked about at times.
  const due = ordered.filter((call) => ready.has(call.taskId!) || (call.checkedAt ?? call.createdAt) < before(15 * 60_000)).slice(0, PER_ROUND);
  for (let i = 0; i < due.length; i += AT_ONCE) await Promise.all(due.slice(i, i + AT_ONCE).map((call) => fetchOrder(login, call, now)));
}

async function readyTasks(login: Login, endpoint: Endpoint): Promise<string[]> {
  const opened = await send(login, endpoint.queue!.ready).then(openAnswer, () => null);
  return opened && "tasks" in opened ? (opened.tasks[0]?.result ?? []).flatMap((row) => (typeof (row as { id?: unknown })?.id === "string" ? [(row as { id: string }).id] : [])) : [];
}

async function fetchOrder(login: Login, call: Call, now: Date) {
  const endpoint = endpointOf(call.endpoint);
  let received: Received;
  try {
    received = await send(login, `${endpoint.queue!.get}/${encodeURIComponent(call.taskId!)}`);
  } catch (error) {
    if (!(error instanceof TransportError)) throw error;
    if (error.code === "too_large") await settle(call, { state: "failed", code: "too_large" });
    return;
  }
  const opened = openAnswer(received);
  if (!("tasks" in opened) || !opened.tasks[0]) return;
  const [task] = opened.tasks;
  const verdict = judge(task, call.parameters ? { endpoint, parameters: call.parameters } : null);
  const old = now.getTime() - call.createdAt.getTime() > LOST_AFTER_MS;
  if (verdict.state === "queued" || verdict.meaning === "gone") {
    // Lost only once the provider itself, asked after the limit, does not have it.
    if (old || task.status_code === 40403 || task.status_code === 40105) await settle(call, { state: "lost", code: "did_not_come_back", statusCode: task.status_code });
    else await db.update(providerCall).set({ checkedAt: now }).where(and(eq(providerCall.id, call.id), eq(providerCall.state, "ordered")));
    return;
  }
  if (verdict.meaning === "stopped" || verdict.meaning === "busy") return;
  // The order was charged when it was set, so what the answer repeats is not added.
  await settle(call, { ...endingOf(verdict, task), cost: call.cost === null ? task.cost : undefined }, received);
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
    else if (age > GIVE_UP_AFTER_MS) await settle(call, { state: "unknown", code: "outcome_unknown" });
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
  const recent = await db.selectDistinct({ endpoint: providerCall.endpoint }).from(providerCall).where(and(sql`${providerCall.createdAt} >= ${from}`));
  for (const family of new Set(recent.map(({ endpoint }) => endpointOf(endpoint).family))) {
    const { tasks } = await listTasks(login, family, from, now);
    for (const { id, tag, cost } of tasks) {
      if (cost === undefined) continue;
      const mine = tag && /^[0-9a-f-]{36}$/.test(tag) ? or(eq(providerCall.taskId, id), eq(providerCall.id, tag)) : eq(providerCall.taskId, id);
      await db.update(providerCall).set({ cost: String(cost) }).where(and(mine, or(isNull(providerCall.cost), sql`${providerCall.cost} <> ${String(cost)}::numeric`), inArray(providerCall.state, ["ordered", "done", "partial", "empty", "wrong_place", "unknown", "lost", "failed"])));
    }
  }
}
