import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, numeric, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";
import { LOOKALIKE_KINDS, PRICE_OWNERS, type Recommended, SOURCE_TYPES, STATEMENT_TYPES, TREATMENTS, TYPED_BY, VERDICTS } from "./answer-kinds";
import { answer } from "./answer-schema";
import { instant, oneOf, user } from "./auth-schema";
import { fact } from "./profile-schema";
import { modelCall, providerCall } from "./provider-schema";
import { run, site } from "./site-schema";

// What was concluded from the answers: what a model read in them and what a person decided. The answers themselves stay as they are.

/**
 * One reading of one answer by one model with one prompt. Another model or prompt makes a new row and the old one stays, so
 * two of them are never mixed. One run reads an answer once. A reading that could not be made is a row with its reason: "not read" is not "nothing there".
 */
export const answerReading = pgTable(
  "answer_reading",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    answerId: uuid("answer_id").notNull().references(() => answer.id, { onDelete: "cascade" }),
    /** The run that made it, which may be a later one than that of the answer. */
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    /** Fingerprint of the names, facts and listing it was read with. */
    madeWith: text("made_with").notNull(),
    problem: text("problem"),
    refused: boolean("refused").default(false).notNull(),
    treatment: text("treatment", { enum: TREATMENTS }),
    /** The words of the answer that show it. */
    quote: text("quote"),
    /** In the order of the answer. The place of the firm in it is counted by code. */
    recommended: jsonb("recommended").$type<Recommended[]>().default([]).notNull(),
    modelCallId: uuid("model_call_id").references(() => modelCall.id, { onDelete: "set null" }),
    readAt: instant("read_at").defaultNow().notNull(),
  },
  (table) => [
    unique("answer_reading_once").on(table.answerId, table.runId),
    index("answer_reading_site_idx").on(table.siteId),
    index("answer_reading_run_idx").on(table.runId),
    check("answer_reading_treatment_check", sql`${table.treatment} in (${oneOf(TREATMENTS)}) and (${table.problem} is null) = (${table.treatment} is not null)`),
  ],
);

/** One statement of an answer about the firm, or an amount it gives for a service, with the verdict that is proposed. */
export const answerStatement = pgTable(
  "answer_statement",
  {
    readingId: uuid("reading_id").notNull().references(() => answerReading.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    type: text("type", { enum: STATEMENT_TYPES }).notNull(),
    quote: text("quote").notNull(),
    value: text("value").notNull(),
    priceOf: text("price_of", { enum: PRICE_OWNERS }),
    /** The row of the register it was compared with. */
    factId: uuid("fact_id").references(() => fact.id, { onDelete: "set null" }),
    /** Null: there was nothing to compare it with, and `unchecked` says why. */
    verdict: text("verdict", { enum: VERDICTS }),
    unchecked: text("unchecked"),
  },
  (table) => [
    primaryKey({ columns: [table.readingId, table.position] }),
    check("answer_statement_type_check", sql`${table.type} in (${oneOf(STATEMENT_TYPES)}) and ${table.priceOf} in (${oneOf(PRICE_OWNERS)}) and (${table.type} = 'price') = (${table.priceOf} is not null)`),
    check("answer_statement_verdict_check", sql`${table.verdict} in (${oneOf(VERDICTS)}) and (${table.verdict} is null) = (${table.unchecked} is not null)`),
  ],
);

/** What a person decided about a statement. It belongs to the words of the answer, so it holds for every later reading of them. */
export const statementDecision = pgTable(
  "statement_decision",
  {
    answerId: uuid("answer_id").notNull().references(() => answer.id, { onDelete: "cascade" }),
    /** The kind and the quote in one form. */
    statement: text("statement").notNull(),
    /** Null: an amount that is not the firm's. */
    verdict: text("verdict", { enum: VERDICTS }),
    priceOf: text("price_of", { enum: PRICE_OWNERS }),
    by: text("by").notNull().references(() => user.id),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.answerId, table.statement] }),
    check("statement_decision_check", sql`${table.verdict} in (${oneOf(VERDICTS)}) and ${table.priceOf} in (${oneOf(PRICE_OWNERS)}) and (${table.verdict} is null) = coalesce(${table.priceOf} <> 'firm', false)`),
  ],
);

/** What a person said about an answer that names somebody: it is our firm, or it is not. */
export const answerRuling = pgTable("answer_ruling", {
  answerId: uuid("answer_id").primaryKey().references(() => answer.id, { onDelete: "cascade" }),
  isUs: boolean("is_us").notNull(),
  by: text("by").notNull().references(() => user.id),
  at: instant("at").defaultNow().notNull(),
});

/** What a site is not to be confused with. */
export const siteLookalike = pgTable(
  "site_lookalike",
  {
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: LOOKALIKE_KINDS }).notNull(),
    value: text("value").notNull(),
    by: text("by").notNull().references(() => user.id),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.kind, table.value] }), check("site_lookalike_check", sql`${table.kind} in (${oneOf(LOOKALIKE_KINDS)}) and length(trim(${table.value})) > 0`)],
);

/** What kind of website a domain is. Known once for every site: only the site itself and its competitors are told apart before. */
export const sourceDomain = pgTable(
  "source_domain",
  {
    host: text("host").primaryKey(),
    /** Null: the model could not tell. */
    type: text("type", { enum: SOURCE_TYPES }),
    typedBy: text("typed_by", { enum: TYPED_BY }).notNull(),
    memberId: text("member_id").references(() => user.id),
    modelCallId: uuid("model_call_id").references(() => modelCall.id, { onDelete: "set null" }),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [check("source_domain_check", sql`${table.type} in (${oneOf(SOURCE_TYPES)}) and ${table.typedBy} in (${oneOf(TYPED_BY)}) and (${table.typedBy} = 'member') = (${table.memberId} is not null)`)],
);

/** What the provider's database of AI answers says, next to our own measurement and never added to it. */
export const mentionData = pgTable(
  "mention_data",
  {
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    part: text("part").notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    callId: uuid("call_id").references(() => providerCall.id, { onDelete: "set null" }),
    at: instant("at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.part] })],
);

/** How far apart the repetitions of point zero lie: a later change inside it is no change. Counted from one version of the readings. */
export const runNoise = pgTable(
  "run_noise",
  {
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    metric: text("metric").notNull(),
    basis: text("basis").notNull(),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    /** Highest minus lowest share, 0 to 1. */
    spread: numeric("spread").notNull(),
    /** Answers behind the share of each repetition. */
    answers: integer("answers").array().notNull(),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.metric, table.basis] })],
);
