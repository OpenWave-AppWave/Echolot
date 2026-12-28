import { sql } from "drizzle-orm";
import { check, doublePrecision, index, integer, jsonb, pgTable, text, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { modelCall, providerCall } from "./provider-schema";
import { AI_VOLUME_STATES, BASKETS, type Demand, type Month, PHRASE_ORIGINS, QUESTION_SOURCES, SCOPES, SKIP_REASONS, SUBJECTS, WORDED_BY } from "./question-kinds";
import { run, site } from "./site-schema";

// What customers ask, what they type, and the sets of questions that are measured.

const id = () => uuid("id").primaryKey().defaultRandom();
const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });
const createdAt = () => instant("created_at").defaultNow().notNull();
const callId = () => uuid("call_id").references(() => providerCall.id, { onDelete: "set null" });

/** One question customers have. A phrase, a question of a set, a page and an article about it all refer to this row. */
export const topic = pgTable(
  "topic",
  {
    id: id(),
    siteId: siteId(),
    question: text("question").notNull(),
    /** Equal for two forms of one question. */
    key: text("key").notNull(),
    subject: text("subject", { enum: SUBJECTS }).notNull(),
    /** Null: nobody has corrected the subject. */
    subjectBy: text("subject_by").references(() => user.id),
    source: text("source", { enum: QUESTION_SOURCES }).notNull(),
    /** What it was found as or made of. */
    sourceText: text("source_text").notNull(),
    service: text("service"),
    /** Null: not sorted yet, so it starts no new work. */
    scope: text("scope", { enum: SCOPES }),
    /** Set: a person said it, and neither a rule nor the model changes it. */
    scopeBy: text("scope_by").references(() => user.id),
    scopeCallId: uuid("scope_call_id").references(() => modelCall.id, { onDelete: "set null" }),
    /** When it last left those set aside: a run that began before is not counted over it. */
    backAt: instant("back_at"),
    callId: callId(),
    addedBy: text("added_by").references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("topic_once").on(table.siteId, table.key),
    check("topic_question_check", sql`length(${table.question}) between 1 and 2000`),
    check("topic_subject_check", sql`${table.subject} in (${oneOf(SUBJECTS)})`),
    check("topic_source_check", sql`${table.source} in (${oneOf(QUESTION_SOURCES)}) and length(trim(${table.sourceText})) > 0`),
    check("topic_scope_check", sql`${table.scope} in (${oneOf(SCOPES)})`),
    check("topic_added_check", sql`(${table.source} in ('customer', 'team')) = (${table.addedBy} is not null)`),
  ],
);

/** What people type in a search engine, with what the provider knows about it for one country. */
export const phrase = pgTable(
  "phrase",
  {
    id: id(),
    siteId: siteId(),
    topicId: uuid("topic_id").references(() => topic.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    /** The phrase the provider counts together with this one. */
    coreKeyword: text("core_keyword"),
    service: text("service"),
    /** Of two letters, as in the profile the phrases were read for. */
    country: text("country").notNull(),
    language: text("language").notNull(),
    /** As the provider gave them; a missing month is not a zero. */
    months: jsonb("months").$type<Month[]>().default([]).notNull(),
    cpc: doublePrecision("cpc"),
    competition: doublePrecision("competition"),
    difficulty: integer("difficulty"),
    intent: text("intent"),
    /** How popular it was in each part of the last 12 months, from 0 to 100. Null: not read. */
    trend: jsonb("trend").$type<{ from: string; to: string; value: number | null }[]>(),
    aiVolume: integer("ai_volume"),
    aiVolumeState: text("ai_volume_state", { enum: AI_VOLUME_STATES }).default("not_read").notNull(),
    callId: callId(),
    origin: text("origin", { enum: PHRASE_ORIGINS }).notNull(),
    /** When its demand was asked for. Null: not yet, so nothing can be said about it. */
    readAt: instant("read_at"),
    /** The main phrase of the group it stands in. Null: it is in no group of the list. */
    groupHead: text("group_head"),
    /** The answer with Google's results for it that was read whole. Null: none was. */
    resultsCallId: uuid("results_call_id").references(() => providerCall.id, { onDelete: "set null" }),
    /** Where the website stood in those results; null beside an answer: not among the first twenty. */
    ownUrl: text("own_url"),
    ownRank: integer("own_rank"),
    /** A member does not want it. The same three on every phrase of the group. */
    skipReason: text("skip_reason", { enum: SKIP_REASONS }),
    skippedBy: text("skipped_by").references(() => user.id),
    skippedAt: instant("skipped_at"),
  },
  (table) => [
    unique("phrase_once").on(table.siteId, table.country, table.language, table.text),
    index("phrase_topic_idx").on(table.topicId),
    check("phrase_text_check", sql`length(${table.text}) between 1 and 250`),
    index("phrase_group_idx").on(table.siteId, table.groupHead),
    check("phrase_skip_check", sql`${table.skipReason} in (${oneOf(SKIP_REASONS)}) and (${table.skipReason} is null) = (${table.skippedAt} is null) and (${table.skipReason} is null) = (${table.skippedBy} is null)`),
    check("phrase_rank_check", sql`(${table.ownRank} is null) = (${table.ownUrl} is null) and ${table.ownRank} between 1 and 20`),
    check("phrase_origin_check", sql`${table.origin} in (${oneOf(PHRASE_ORIGINS)})`),
    check("phrase_ai_volume_check", sql`${table.aiVolumeState} in (${oneOf(AI_VOLUME_STATES)}) and (${table.aiVolumeState} = 'known') = (${table.aiVolume} is not null)`),
  ],
);

/** Once `approvedAt` is set, triggers refuse any change of the set and its questions. */
export const questionSet = pgTable(
  "question_set",
  {
    id: id(),
    siteId: siteId(),
    version: integer("version").notNull(),
    /** The run that proposed it; null when a person started it from the version before. */
    runId: uuid("run_id").references(() => run.id, { onDelete: "cascade" }),
    wordedBy: text("worded_by", { enum: WORDED_BY }),
    /** When a person last changed it. A run never puts its proposal over that. */
    editedAt: instant("edited_at"),
    approvedAt: instant("approved_at"),
    approvedBy: text("approved_by").references(() => user.id),
    createdAt: createdAt(),
  },
  (table) => [
    unique("question_set_version_unique").on(table.siteId, table.version),
    uniqueIndex("question_set_one_draft").on(table.siteId).where(sql`approved_at is null`),
    check("question_set_approved_check", sql`num_nulls(${table.approvedAt}, ${table.approvedBy}) <> 1`),
    check("question_set_worded_check", sql`${table.wordedBy} in (${oneOf(WORDED_BY)})`),
  ],
);

/** A question of one set. Its source and demand are copied here, so that an approved set always says where it came from. */
export const question = pgTable(
  "question",
  {
    id: id(),
    questionSetId: uuid("question_set_id").notNull().references(() => questionSet.id, { onDelete: "cascade" }),
    /** The migration makes this one deferred: a site that is deleted may lose its topics before its sets. */
    topicId: uuid("topic_id").notNull().references(() => topic.id),
    position: integer("position").notNull(),
    text: text("text").notNull(),
    basket: text("basket", { enum: BASKETS }).notNull(),
    service: text("service"),
    source: text("source", { enum: QUESTION_SOURCES }).notNull(),
    sourceText: text("source_text").notNull(),
    demand: jsonb("demand").$type<Demand>(),
  },
  (table) => [
    unique("question_position_unique").on(table.questionSetId, table.position),
    index("question_topic_idx").on(table.topicId),
    check("question_text_check", sql`length(${table.text}) between 1 and 500`),
    check("question_basket_check", sql`${table.basket} in (${oneOf(BASKETS)})`),
    check("question_source_check", sql`${table.source} in (${oneOf(QUESTION_SOURCES)}) and length(trim(${table.sourceText})) > 0`),
  ],
);
