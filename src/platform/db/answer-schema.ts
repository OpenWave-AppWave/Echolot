import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";
import { ANSWER_BASES, ANSWER_ORIGINS, ANSWER_STATES, type LocalBusiness, PLATFORM_STATES, PLATFORMS } from "./answer-kinds";
import { instant, oneOf } from "./auth-schema";
import { providerCall } from "./provider-schema";
import { question } from "./question-schema";
import { run, site } from "./site-schema";

/** How a run asks one platform: decided once, before its first question, so that every answer of the run was asked alike. */
export const runPlatform = pgTable(
  "run_platform",
  {
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    platform: text("platform", { enum: PLATFORMS }).notNull(),
    state: text("state", { enum: PLATFORM_STATES }).notNull(),
    /** Why it is not asked. */
    reason: text("reason"),
    /** The model that is asked for. Null: the app or the search engine chooses it. */
    model: text("model"),
    locationCode: integer("location_code"),
    country: text("country"),
    city: text("city"),
    language: text("language").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.platform] }),
    check("run_platform_check", sql`${table.platform} in (${oneOf(PLATFORMS)}) and ${table.state} in (${oneOf(PLATFORM_STATES)}) and (${table.state} = 'not_asked') = (${table.reason} is not null)`),
  ],
);

/** One answer to one question, word for word. A trigger refuses any change: what is concluded from it is stored elsewhere. */
export const answer = pgTable(
  "answer",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    /** The migration makes this one deferred: a site that is deleted may lose its questions before its answers. */
    questionId: uuid("question_id").notNull().references(() => question.id),
    platform: text("platform", { enum: PLATFORMS }).notNull(),
    origin: text("origin", { enum: ANSWER_ORIGINS }).notNull(),
    repetition: integer("repetition").notNull(),
    /** A broken answer is asked for once more; both stay. */
    attempt: integer("attempt").notNull(),
    state: text("state", { enum: ANSWER_STATES }).notNull(),
    /** Why it is broken. */
    reason: text("reason"),
    basis: text("basis", { enum: ANSWER_BASES }),
    /** As the assistant wrote it, in markdown. */
    text: text("text"),
    /** As the assistant named itself. */
    model: text("model"),
    locationCode: integer("location_code"),
    /** Where it was asked from. Null: a model without search has no place. */
    country: text("country"),
    /** Null: asked for the whole country. */
    city: text("city"),
    language: text("language").notNull(),
    /** What the assistant looked for before it answered. */
    queries: jsonb("queries").$type<string[]>().default([]).notNull(),
    businesses: jsonb("businesses").$type<LocalBusiness[]>().default([]).notNull(),
    callId: uuid("call_id").references(() => providerCall.id, { onDelete: "set null" }),
    answeredAt: instant("answered_at").notNull(),
  },
  (table) => [
    unique("answer_once").on(table.runId, table.platform, table.questionId, table.repetition, table.attempt),
    index("answer_site_idx").on(table.siteId, table.answeredAt),
    index("answer_question_idx").on(table.questionId),
    check("answer_platform_check", sql`${table.platform} in (${oneOf(PLATFORMS)}) and ${table.origin} in (${oneOf(ANSWER_ORIGINS)})`),
    check("answer_count_check", sql`${table.repetition} between 1 and 3 and ${table.attempt} between 1 and 2`),
    check("answer_state_check", sql`${table.state} in (${oneOf(ANSWER_STATES)}) and (${table.state} = 'error') = (${table.reason} is not null) and (${table.state} = 'valid') = (${table.basis} is not null) and (${table.state} <> 'valid' or length(trim(${table.text})) > 0)`),
    check("answer_basis_check", sql`${table.basis} in (${oneOf(ANSWER_BASES)})`),
  ],
);

/** A page an answer names, in its order. `cited`: the answer rests on it; otherwise the assistant only found it. */
export const answerSource = pgTable(
  "answer_source",
  {
    answerId: uuid("answer_id").notNull().references(() => answer.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    url: text("url").notNull(),
    /** Without `www.`. */
    host: text("host").notNull(),
    title: text("title"),
    cited: boolean("cited").notNull(),
  },
  (table) => [primaryKey({ columns: [table.answerId, table.position] }), index("answer_source_host_idx").on(table.host), check("answer_source_url_check", sql`${table.url} ~ '^https?://'`)],
);
