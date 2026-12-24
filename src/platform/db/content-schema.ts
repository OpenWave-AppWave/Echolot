import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf } from "./auth-schema";
import { modelCall } from "./provider-schema";
import { topic } from "./question-schema";
import { firm, page, run, site } from "./site-schema";

// What a model proposed about the pages of a website. What code counts on them is in site_probe.

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });
const runId = () => uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" });
const modelCallId = () => uuid("model_call_id").references(() => modelCall.id, { onDelete: "set null" });

/** Points a person gave in place of those that were proposed. */
export type CardCorrection = { criterion: string; points: 0 | 1 | 2; by: string; at: string };

/**
 * One page as a model read it in one run: the points and sentences it proposed, once each sentence was found on the page.
 * The sum is not here, because it is counted anew from these and from what code counted.
 */
export const pageCard = pgTable(
  "page_card",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: siteId(),
    runId: runId(),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    /** The competitor whose page it is. */
    firmId: uuid("firm_id").references(() => firm.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    /** Why it was not read. */
    problem: text("problem"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    corrections: jsonb("corrections").$type<CardCorrection[]>().default([]).notNull(),
    model: text("model"),
    promptVersion: integer("prompt_version").notNull(),
    modelCallId: modelCallId(),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [
    unique("page_card_once").on(table.runId, table.address),
    index("page_card_site_idx").on(table.siteId, table.at),
    index("page_card_page_idx").on(table.pageId),
    index("page_card_firm_idx").on(table.firmId),
    check("page_card_owner_check", sql`num_nonnulls(${table.pageId}, ${table.firmId}) = 1`),
    check("page_card_result_check", sql`num_nonnulls(${table.problem}, ${table.result}) = 1 and (${table.result} is null) = (${table.model} is null)`),
    check("page_card_problem_check", sql`${table.problem} ~ '^\\w{1,40}$'`),
  ],
);

export const TOPIC_STATES = ["yes", "partly", "no"] as const;
export type TopicState = (typeof TOPIC_STATES)[number];
/** Whether the website answers a question of its customers, as one run found it. A question without a row was not checked. */
export const topicAnswer = pgTable(
  "topic_answer",
  {
    runId: runId(),
    topicId: uuid("topic_id").notNull().references(() => topic.id, { onDelete: "cascade" }),
    state: text("state", { enum: TOPIC_STATES }).notNull(),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    /** The words of the page. */
    quote: text("quote"),
    /** The fact that is not there. */
    missing: text("missing"),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    modelCallId: modelCallId(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.topicId] }),
    index("topic_answer_topic_idx").on(table.topicId),
    index("topic_answer_page_idx").on(table.pageId),
    check("topic_answer_state_check", sql`${table.state} in (${oneOf(TOPIC_STATES)})`),
    check("topic_answer_quote_check", sql`(${table.state} = 'no') = (${table.quote} is null) and (${table.quote} is null) = (${table.pageId} is null) and (${table.state} = 'yes') = (${table.missing} is null)`),
  ],
);
