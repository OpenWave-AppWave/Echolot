import { sql } from "drizzle-orm";
import { boolean, check, customType, index, integer, jsonb, numeric, pgTable, smallint, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { runStep, site } from "./site-schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export type RawAbout = { source: "gsc" | "ga4" | "bing" | "indexnow" | "copilot"; property: string; report: string; from?: string; to?: string };

/** What a provider answered, whole and packed with gzip. Never changed (trigger): every result can be computed from it again. */
export const rawResponse = pgTable(
  "raw_response",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null for what belongs to no site, such as a list of locations. */
    siteId: uuid("site_id").references(() => site.id, { onDelete: "cascade" }),
    body: bytea("body").notNull(),
    /** What was asked, for an answer of Search Console, Analytics, Bing or IndexNow, and which report a file is of: without it the body alone cannot be computed again. */
    about: jsonb("about").$type<RawAbout>(),
    /** Its size before packing. */
    bytes: integer("bytes").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [index("raw_response_site_idx").on(table.siteId, table.createdAt)],
);

export const CALL_MODES = ["live", "queue"] as const;
export type CallMode = (typeof CALL_MODES)[number];
/**
 * `unknown`: sent, and nobody knows whether it was taken. `lost`: ordered and never came back. `failed`: gave nothing to use.
 * `released`: certainly not taken or not charged, so its unit may be asked again. Only this state allows that.
 */
export const CALL_STATES = ["sending", "ordered", "done", "partial", "empty", "wrong_place", "unknown", "lost", "failed", "released"] as const;
export type CallState = (typeof CALL_STATES)[number];

/**
 * One task given to a paid provider, stored before it is sent, so that nothing is paid without a trace. The indexes keep it
 * paid once: one per unit of a step, and one at a time for the same shared question of a site. Triggers refuse a deletion
 * and a change of what was asked; when its site is removed, only the amount stays.
 */
export const providerCall = pgTable(
  "provider_call",
  {
    /** Also the tag of an order, by which it is found when its answer was lost. */
    id: uuid("id").primaryKey().defaultRandom(),
    /** Its name in the closed list of the provider's client. */
    endpoint: text("endpoint").notNull(),
    mode: text("mode", { enum: CALL_MODES }).notNull(),
    siteId: uuid("site_id").references(() => site.id, { onDelete: "set null" }),
    runStepId: uuid("run_step_id").references(() => runStep.id, { onDelete: "set null" }),
    unit: text("unit"),
    /** Which repetition of the question it is. */
    repeat: smallint("repeat").default(1).notNull(),
    askKey: text("ask_key"),
    /** Whoever asks the same may receive this answer; false when a new one was demanded. */
    shared: boolean("shared").notNull(),
    parameters: jsonb("parameters").$type<Record<string, unknown>>(),
    askedLocation: integer("asked_location"),
    askedLanguage: text("asked_language"),
    askedDevice: text("asked_device"),
    returnedLocation: integer("returned_location"),
    returnedLanguage: text("returned_language"),
    state: text("state", { enum: CALL_STATES }).default("sending").notNull(),
    /** Why it did not give a full answer: the app's own short name, never the provider's message. */
    code: text("code"),
    /** The provider's own status, as a number. */
    statusCode: integer("status_code"),
    /** In US dollars, as the provider gives it. Null is "no data", never nothing. */
    cost: numeric("cost"),
    taskId: text("task_id"),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    durationMs: integer("duration_ms"),
    createdAt: instant("created_at").defaultNow().notNull(),
    /** When an order was last asked about. */
    checkedAt: instant("checked_at"),
    /** When the provider read what it answered: the date of the result. */
    readAt: instant("read_at"),
    settledAt: instant("settled_at"),
  },
  (table) => [
    uniqueIndex("provider_call_unit_idx").on(table.runStepId, table.unit, table.repeat).where(sql`state <> 'released'`),
    uniqueIndex("provider_call_open_idx").on(sql`coalesce(${table.siteId}, '00000000-0000-0000-0000-000000000000')`, table.askKey, table.mode).where(sql`shared and state in ('sending', 'ordered')`),
    uniqueIndex("provider_call_task_idx").on(table.taskId),
    index("provider_call_fresh_idx").on(table.siteId, table.askKey, table.readAt),
    index("provider_call_step_idx").on(table.runStepId),
    index("provider_call_cost_idx").on(table.createdAt, table.siteId, table.cost),
    index("provider_call_waiting_idx").on(table.createdAt).where(sql`state in ('sending', 'ordered')`),
    index("provider_call_raw_idx").on(table.rawResponseId),
    check("provider_call_mode_check", sql`${table.mode} in (${oneOf(CALL_MODES)})`),
    check("provider_call_state_check", sql`${table.state} in (${oneOf(CALL_STATES)})`),
    check("provider_call_code_check", sql`${table.code} ~ '^\\w{1,40}$'`),
    check("provider_call_cost_check", sql`${table.cost} >= 0`),
    check("provider_call_settled_check", sql`(${table.settledAt} is null) = (${table.state} in ('sending', 'ordered'))`),
    // An answer that can be used has its date and its body.
    check("provider_call_answer_check", sql`${table.state} not in ('done', 'partial', 'empty') or ${table.readAt} is not null`),
  ],
);

/** As in `provider_call`; a model answers at once, so nothing is ordered. */
export const MODEL_CALL_STATES = ["sending", "done", "failed", "unknown", "released"] as const;
export type ModelCallState = (typeof MODEL_CALL_STATES)[number];

/**
 * One request to a language model, stored before it is sent. A unit of a step may take several, one after another; the index
 * keeps two processes from sending the same one. Triggers refuse a deletion and a change of what was asked; when its site is
 * removed, only the amount and the model stay.
 */
export const modelCall = pgTable(
  "model_call",
  {
    /** Also the mark around the input in the request of a call without a run. */
    id: uuid("id").primaryKey().defaultRandom(),
    job: text("job").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    modelAsked: text("model_asked").notNull(),
    modelReturned: text("model_returned"),
    /** Who ran the model, when the answer says it. */
    provider: text("provider"),
    /** The answer's id at the provider. */
    generationId: text("generation_id"),
    siteId: uuid("site_id").references(() => site.id, { onDelete: "set null" }),
    runStepId: uuid("run_step_id").references(() => runStep.id, { onDelete: "set null" }),
    unit: text("unit"),
    attempt: smallint("attempt").default(1).notNull(),
    /** Hash of everything that was asked, so that a unit never gets the answer to another question. */
    askKey: text("ask_key"),
    state: text("state", { enum: MODEL_CALL_STATES }).default("sending").notNull(),
    /** The app's own short name, never the provider's message. */
    code: text("code"),
    statusCode: integer("status_code"),
    /** When the provider allows the next request. */
    retryAt: instant("retry_at"),
    tokensIn: integer("tokens_in"),
    tokensOut: integer("tokens_out"),
    /** Part of `tokens_out`. */
    tokensReasoning: integer("tokens_reasoning"),
    /** Parts of `tokens_in`: read from the provider's cache, and written to it. Null is "no data", as in every call made before they were kept. */
    tokensCached: integer("tokens_cached"),
    tokensCacheWrite: integer("tokens_cache_write"),
    /** In US dollars. Null is "no data", never nothing. */
    cost: numeric("cost"),
    /** The most it could cost, in US dollars, said before it was sent. */
    reserved: numeric("reserved"),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    durationMs: integer("duration_ms"),
    createdAt: instant("created_at").defaultNow().notNull(),
    settledAt: instant("settled_at"),
  },
  (table) => [
    uniqueIndex("model_call_unit_idx").on(table.runStepId, table.unit, table.attempt),
    index("model_call_cost_idx").on(table.createdAt, table.siteId, table.cost),
    index("model_call_raw_idx").on(table.rawResponseId),
    index("model_call_open_idx").on(table.createdAt).where(sql`state = 'sending'`),
    index("model_call_retry_idx").on(table.retryAt).where(sql`retry_at is not null`),
    check("model_call_state_check", sql`${table.state} in (${oneOf(MODEL_CALL_STATES)})`),
    check("model_call_code_check", sql`${table.code} ~ '^\\w{1,40}$'`),
    check("model_call_version_check", sql`${table.promptVersion} > 0 and ${table.attempt} > 0`),
    check("model_call_amounts_check", sql`${table.cost} >= 0 and ${table.tokensIn} >= 0 and ${table.tokensOut} >= 0 and ${table.tokensReasoning} >= 0 and ${table.tokensCached} >= 0 and ${table.tokensCacheWrite} >= 0 and ${table.reserved} >= 0`),
    check("model_call_settled_check", sql`(${table.settledAt} is null) = (${table.state} = 'sending')`),
    check("model_call_answer_check", sql`${table.state} <> 'done' or ${table.modelReturned} is not null`),
  ],
);

export const MODEL_CHECK_STATES = ["running", "done", "failed"] as const;
/** `scores`: for each job how many things a person and the model agree on. `differences`: the answers where they do not. */
export type ModelCheckResult = {
  scores: { job: string; agreed: number; of: number; enough: boolean }[];
  differences: { number: number; jobs: string[]; problem: string | null }[];
};
/** One comparison of a model with a person on invented answers. A model is saved for reading only when its newest one, with the instructions of today, found enough agreement. */
export const modelCheck = pgTable(
  "model_check",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    model: text("model").notNull(),
    /** The dated name: another one is another model. */
    canonical: text("canonical").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    state: text("state", { enum: MODEL_CHECK_STATES }).default("running").notNull(),
    /** Why it did not end: the app's own short name. */
    code: text("code"),
    /** Null until it is done. */
    enough: boolean("enough"),
    result: jsonb("result").$type<ModelCheckResult>(),
    /** In US dollars. Null is "no data", never nothing. */
    cost: numeric("cost"),
    /** Null from the command line. */
    startedBy: text("started_by").references(() => user.id, { onDelete: "set null" }),
    startedAt: instant("started_at").defaultNow().notNull(),
    endedAt: instant("ended_at"),
  },
  (table) => [
    // One at a time in the whole instance.
    uniqueIndex("model_check_running_idx").on(table.state).where(sql`state = 'running'`),
    index("model_check_model_idx").on(table.model, table.startedAt),
    check("model_check_state_check", sql`${table.state} in (${oneOf(MODEL_CHECK_STATES)})`),
    check("model_check_code_check", sql`${table.code} ~ '^\\w{1,40}$'`),
    check("model_check_done_check", sql`(${table.state} = 'done') = (${table.enough} is not null and ${table.result} is not null)`),
    check("model_check_ended_check", sql`(${table.state} = 'running') = (${table.endedAt} is null)`),
  ],
);
