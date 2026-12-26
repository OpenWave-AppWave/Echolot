import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, smallint, text, unique, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { rawResponse } from "./provider-schema";
import { topic } from "./question-schema";
import { page, run, site } from "./site-schema";

// The score of a run and the work that follows from it. Code derives both from what other tables keep.

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

/** One derivation of one run. A row is added when the rules or the result change; an old one is never rewritten. */
export const runScore = pgTable(
  "run_score",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: siteId(),
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    rulesVersion: integer("rules_version").notNull(),
    score: smallint("score"),
    bottleneck: smallint("bottleneck"),
    stages: jsonb("stages").$type<unknown[]>().notNull(),
    gate: jsonb("gate").$type<string[]>().notNull(),
    /** What the result was computed from that may change later: the type of the firm, the question set, versions. */
    inputs: jsonb("inputs").$type<Record<string, unknown>>().notNull(),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [
    unique("run_score_version").on(table.runId, table.version),
    index("run_score_site_idx").on(table.siteId, table.at),
    check("run_score_score_check", sql`${table.score} between 0 and 100`),
    check("run_score_bottleneck_check", sql`${table.bottleneck} between 1 and 5`),
  ],
);

export const TASK_STATES = ["open", "accepted", "done", "dismissed"] as const;
export type TaskState = (typeof TASK_STATES)[number];
export const TASK_EFFORTS = ["s", "m", "l"] as const;
export const TASK_OWNERS = ["owner", "us", "developer"] as const;
export const TASK_AREAS = ["content", "technical", "off_site", "measurement"] as const;
/** How "done" is known: the app saw the change, or a person said so. */
export const DONE_HOW = ["seen", "person"] as const;

/** What was seen when a task was last derived. A snapshot, because judging again replaces the findings. */
export type TaskReason = { code: string; stage: number | null; details: Record<string, unknown>; evidence: string; tool: string | null; measuredAt: string; rawResponseId: string | null };

/** One matter on one place, the same across runs. */
export const task = pgTable(
  "task",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: siteId(),
    matter: text("matter").notNull(),
    /** '' for the whole site, else an address, a service or a topic. */
    place: text("place").notNull(),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "set null" }),
    topicId: uuid("topic_id").references(() => topic.id, { onDelete: "set null" }),
    stage: smallint("stage"),
    strength: text("strength", { enum: ["strong", "medium", "cheap"] }).notNull(),
    impact: smallint("impact").notNull(),
    effort: text("effort", { enum: TASK_EFFORTS }).notNull(),
    owner: text("owner", { enum: TASK_OWNERS }).notNull(),
    area: text("area", { enum: TASK_AREAS }).notNull(),
    phase: text("phase").notNull(),
    isGuess: boolean("is_guess").notNull(),
    reasons: jsonb("reasons").$type<TaskReason[]>().notNull(),
    state: text("state", { enum: TASK_STATES }).default("open").notNull(),
    doneHow: text("done_how", { enum: DONE_HOW }),
    doneAt: instant("done_at"),
    /** When a measurement stopped seeing the matter: it is out of the queue, and kept. */
    goneAt: instant("gone_at"),
    /** The last run that measured the matter. */
    lastRunId: uuid("last_run_id").references(() => run.id, { onDelete: "set null" }),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("task_identity").on(table.siteId, table.matter, table.place),
    index("task_page_idx").on(table.pageId),
    index("task_topic_idx").on(table.topicId),
    check("task_stage_check", sql`${table.stage} between 1 and 5`),
    check("task_impact_check", sql`${table.impact} between 1 and 3`),
    check("task_strength_check", sql`${table.strength} in (${oneOf(["strong", "medium", "cheap"])})`),
    check("task_state_check", sql`${table.state} in (${oneOf(TASK_STATES)})`),
    check("task_effort_check", sql`${table.effort} in (${oneOf(TASK_EFFORTS)})`),
    check("task_owner_check", sql`${table.owner} in (${oneOf(TASK_OWNERS)})`),
    check("task_area_check", sql`${table.area} in (${oneOf(TASK_AREAS)})`),
    check("task_done_check", sql`(${table.state} = 'done') = (${table.doneHow} is not null and ${table.doneAt} is not null)`),
  ],
);

/** `withdrawn`: the reading it rested on was wrong, so the app took it out of the queue. */
export const DECISIONS = ["accepted", "done", "dismissed", "reopened", "checked", "withdrawn"] as const;
/** What happened to a task, and by whom; nobody rewrites it. */
export const taskDecision = pgTable(
  "task_decision",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id").notNull().references(() => task.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: DECISIONS }).notNull(),
    reason: text("reason"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    /** Null: the app itself. */
    by: text("by").references(() => user.id, { onDelete: "set null" }),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [
    index("task_decision_task_idx").on(table.taskId, table.at),
    check("task_decision_kind_check", sql`${table.kind} in (${oneOf(DECISIONS)})`),
    check("task_decision_reason_check", sql`${table.kind} <> 'dismissed' or length(${table.reason}) > 0`),
  ],
);
