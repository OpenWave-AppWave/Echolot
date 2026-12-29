import { sql } from "drizzle-orm";
import { type AnyPgColumn, bigint, boolean, check, date, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, uniqueIndex, unique, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { questionSet } from "./question-schema";

// Everything the app knows about a site. One record for one thing: a page and a firm are rows with an identifier that
// other tables refer to, never a list inside a site. All of it goes with the site.

const id = () => uuid("id").primaryKey().defaultRandom();
const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });
const createdAt = () => instant("created_at").defaultNow().notNull();

export const SITE_STATUSES = ["setup", "active"] as const;
export const BUSINESS_TYPES = ["local_service", "national_service", "ecommerce", "personal_brand"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];

/** What the website is built with, as far as the app gives other instructions for it. */
export const PLATFORMS = ["nextjs", "wordpress", "other"] as const;
/** How the site speaks of the firm: "I", "we", or neither. */
export const VOICES = ["i", "we", "neutral"] as const;
export const GENDERS = ["feminine", "masculine"] as const;

export const site = pgTable(
  "site",
  {
    id: id(),
    // As `siteAddress` gives them: "example.com" and "" or "/pl".
    host: text("host").notNull(),
    basePath: text("base_path").default("").notNull(),
    displayUrl: text("display_url").notNull(),
    /** What was pasted, when it led to another address. */
    typedAddress: text("typed_address"),
    /** Null until a person has confirmed the profile: nothing takes a guess for it. */
    brand: text("brand"),
    brandVariants: text("brand_variants").array().default([]).notNull(),
    businessType: text("business_type", { enum: BUSINESS_TYPES }),
    country: text("country"),
    language: text("language"),
    city: text("city"),
    /** The city in DataForSEO's list of locations. */
    locationCode: integer("location_code"),
    /** The most important first. */
    services: text("services").array().default([]).notNull(),
    /** A member corrected something since the result was counted. */
    correctedAt: instant("corrected_at"),
    platform: text("platform", { enum: PLATFORMS }),
    voice: text("voice", { enum: VOICES }),
    gender: text("gender", { enum: GENDERS }),
    /** When a person confirmed all of this. */
    confirmedAt: instant("confirmed_at"),
    confirmedBy: text("confirmed_by").references(() => user.id),
    status: text("status", { enum: SITE_STATUSES }).default("setup").notNull(),
    timeZone: text("time_zone").default("Europe/Warsaw").notNull(),
    /** Since when nothing that costs money starts by itself for this site. Null: it does. */
    autoPausedAt: instant("auto_paused_at"),
    /** Since when the whole measurement is repeated by itself. Null: it is not. */
    measureSince: instant("measure_since"),
    /** Since when an admin lets a repeated measurement also buy what the comparison of competitors needs. Null: nobody said yes. */
    rivalsSince: instant("rivals_since"),
    /** Proposals for the list of competitors that a member put off: which firm, and when. */
    swapRefused: jsonb("swap_refused").$type<{ key: string; at: string }[]>().default([]).notNull(),
    /** From how many points under point zero a drop is an alert. */
    alertDropPoints: smallint("alert_drop_points").default(20).notNull(),
    /** When the home page was last visited to see whether it answers, and how long the answer took. */
    probedAt: instant("probed_at"),
    probeMs: integer("probe_ms"),
    /** When the worker last reported for this site: its mark pulses while this is fresh. */
    workerSeenAt: instant("worker_seen_at"),
    createdAt: createdAt(),
  },
  (table) => [
    unique("site_address_unique").on(table.host, table.basePath),
    check("site_status_check", sql`${table.status} in (${oneOf(SITE_STATUSES)})`),
    check("site_business_type_check", sql`${table.businessType} in (${oneOf(BUSINESS_TYPES)})`),
    check("site_platform_check", sql`${table.platform} in (${oneOf(PLATFORMS)})`),
    check("site_voice_check", sql`${table.voice} in (${oneOf(VOICES)})`),
    check("site_alert_drop_check", sql`${table.alertDropPoints} between 1 and 100`),
    check("site_gender_check", sql`${table.gender} in (${oneOf(GENDERS)})`),
    check("site_confirmed_check", sql`(${table.confirmedAt} is null and ${table.status} = 'setup') or num_nulls(${table.brand}, ${table.country}, ${table.language}) = 0`),
  ],
);

export const PAGE_KINDS = ["home", "offer", "about", "pricing", "post", "other"] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export const page = pgTable(
  "page",
  {
    id: id(),
    siteId: siteId(),
    address: text("address").notNull(),
    kind: text("kind", { enum: PAGE_KINDS }),
    /** One of the 3 to 8 pages that are read closely. */
    studied: boolean("studied").default(false).notNull(),
    createdAt: createdAt(),
  },
  (table) => [unique("page_address_unique").on(table.siteId, table.address), check("page_kind_check", sql`${table.kind} in (${oneOf(PAGE_KINDS)})`)],
);

/** A competitor. At most 5 are active at once (trigger); one that leaves keeps its row with the date. */
export const firm = pgTable(
  "firm",
  {
    id: id(),
    siteId: siteId(),
    name: text("name").notNull(),
    host: text("host"),
    /** Its other websites, as a member typed them: all of them are this one firm. */
    alsoHosts: text("also_hosts").array().default([]).notNull(),
    listingId: text("listing_id"),
    /** Why it is on the list: the counts of where it was seen, as JSON. */
    reason: text("reason").notNull(),
    since: instant("since").defaultNow().notNull(),
    until: instant("until"),
  },
  (table) => [
    uniqueIndex("firm_active_host_idx").on(table.siteId, table.host).where(sql`until is null`),
    uniqueIndex("firm_active_listing_idx").on(table.siteId, table.listingId).where(sql`until is null`),
    check("firm_identified_check", sql`${table.host} is not null or ${table.listingId} is not null`),
    check("firm_reason_check", sql`length(trim(${table.reason})) > 0`),
  ],
);

export const SOURCE_KINDS = ["dataforseo", "ga4", "gsc", "bing", "logs"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
export const SOURCE_STATES = ["not_connected", "connected", "needs_attention", "skipped"] as const;

/** A row exists only once the feature of that source exists. */
export const siteSource = pgTable(
  "site_source",
  {
    siteId: siteId(),
    kind: text("kind", { enum: SOURCE_KINDS }).notNull(),
    state: text("state", { enum: SOURCE_STATES }).notNull(),
    lastSuccessAt: instant("last_success_at"),
    lastErrorCode: text("last_error_code"),
  },
  (table) => [
    primaryKey({ columns: [table.siteId, table.kind] }),
    check("site_source_kind_check", sql`${table.kind} in (${oneOf(SOURCE_KINDS)})`),
    check("site_source_state_check", sql`${table.state} in (${oneOf(SOURCE_STATES)})`),
    check("site_source_error_check", sql`${table.lastErrorCode} ~ '^\\w{1,40}$'`),
  ],
);

/** `test` is made of fake steps and runs only where the operator allowed it. */
export const RUN_KINDS = ["recognition", "questions", "trial", "point_zero", "cycle", "monthly", "drift", "analysis", "google", "bing", "positions", "listing", "keywords", "links", "article", "submission", "test"] as const;
export type RunKind = (typeof RUN_KINDS)[number];
/** Runs that ask the assistants and read the whole website. A `cycle` repeats point zero with the newest approved questions. */
export const MEASUREMENTS = ["trial", "point_zero", "cycle"] as const satisfies RunKind[];
/** Paid readings that repeat by themselves: they wait while those of the site are switched off. */
export const PAID_ROUTINE: readonly RunKind[] = ["positions", "listing", "keywords"];
/** Those that start by themselves only while an admin lets the app measure by itself. */
export const REPEATED: readonly RunKind[] = ["cycle", "keywords"];
/** `waiting`: a paused provider keeps a step; the rest is done. `partial`: finished, but a step failed. */
export const RUN_STATUSES = ["queued", "running", "waiting", "done", "partial", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const UNDER_WAY = ["queued", "running", "waiting"] as const satisfies RunStatus[];

export const run = pgTable(
  "run",
  {
    /** Also the id of its job in the queue. */
    id: id(),
    siteId: siteId(),
    kind: text("kind", { enum: RUN_KINDS }).notNull(),
    status: text("status", { enum: RUN_STATUSES }).default("queued").notNull(),
    questionSetId: uuid("question_set_id").references((): AnyPgColumn => questionSet.id, { onDelete: "cascade" }),
    /** What it was started with, so that only comparable runs are compared. */
    parameters: jsonb("parameters").$type<Record<string, unknown>>().default({}).notNull(),
    /** Raised by whoever takes the run; a worker that holds an older one stores nothing more. */
    lease: integer("lease").default(0).notNull(),
    /** When the newest stored count of its result began: an older one that ends later is dropped. */
    scoredFrom: instant("scored_from"),
    createdAt: createdAt(),
    startedAt: instant("started_at"),
    finishedAt: instant("finished_at"),
    /** It waits for what a provider has in its queue, holds no worker and is looked at again then. */
    resumeAt: instant("resume_at"),
    /** The most its questions to language models may cost, in US dollars. Null: started before there was a limit. */
    readingLimit: numeric("reading_limit"),
    /** Stands around untrusted text in its requests to language models. Random, so that no page can know it. */
    requestMark: uuid("request_mark").defaultRandom().notNull(),
  },
  (table) => [
    index("run_resume_idx").on(table.resumeAt).where(sql`resume_at is not null`),
    uniqueIndex("run_under_way_idx").on(table.siteId, table.kind).where(sql`status in ('queued', 'running', 'waiting')`),
    uniqueIndex("run_point_zero_once").on(table.siteId).where(sql`kind = 'point_zero' and status <> 'failed'`),
    index("run_site_idx").on(table.siteId, table.createdAt),
    check("run_kind_check", sql`${table.kind} in (${oneOf(RUN_KINDS)})`),
    check("run_status_check", sql`${table.status} in (${oneOf(RUN_STATUSES)})`),
    check("run_reading_limit_check", sql`${table.readingLimit} > 0`),
  ],
);

export const STEP_STATUSES = ["queued", "running", "waiting", "done", "failed"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export const runStep = pgTable(
  "run_step",
  {
    id: id(),
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    key: text("key").notNull(),
    /** The assistant or engine it asks, where there is one. */
    platform: text("platform"),
    /** Whose pause stops it. */
    provider: text("provider"),
    status: text("status", { enum: STEP_STATUSES }).default("queued").notNull(),
    done: integer("done").default(0).notNull(),
    total: integer("total"),
    /** The median time between events of this step in earlier finished runs, taken when it starts; null in a first run. */
    usualGapMs: integer("usual_gap_ms"),
    errorCode: text("error_code"),
    startedAt: instant("started_at"),
    finishedAt: instant("finished_at"),
  },
  (table) => [
    unique("run_step_key_unique").on(table.runId, table.key),
    check("run_step_status_check", sql`${table.status} in (${oneOf(STEP_STATUSES)})`),
    check("run_step_count_check", sql`${table.done} between 0 and coalesce(${table.total}, ${table.done})`),
    check("run_step_error_check", sql`${table.errorCode} ~ '^\\w{1,40}$'`),
  ],
);

/** One unit of a step that is done. The key makes a second one impossible, however often the step is started again. */
export const runResult = pgTable(
  "run_result",
  { runStepId: uuid("run_step_id").notNull().references(() => runStep.id, { onDelete: "cascade" }), unit: text("unit").notNull(), createdAt: createdAt() },
  (table) => [primaryKey({ columns: [table.runStepId, table.unit] })],
);

export const RUN_EVENT_TYPES = ["run_queued", "run_started", "step_started", "result_stored", "step_done", "step_waiting", "step_failed", "run_finished", "site_changed"] as const;
export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

/**
 * What happened, for a site or in one of its runs. Append-only: triggers refuse a change, and a deletion of anything but old
 * events or those of a removed site or run. Write it with `appendEvent` only, which keeps the ids in the order of commits.
 */
export const runEvent = pgTable(
  "run_event",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    siteId: siteId(),
    runId: uuid("run_id").references(() => run.id, { onDelete: "cascade" }),
    runStepId: uuid("run_step_id").references(() => runStep.id, { onDelete: "cascade" }),
    type: text("type", { enum: RUN_EVENT_TYPES }).notNull(),
    /** The status a run ended with or the code of an error: never a message, a secret or what a provider answered. */
    code: text("code"),
    unit: text("unit"),
    done: integer("done"),
    total: integer("total"),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [
    index("run_event_site_idx").on(table.siteId, table.id),
    index("run_event_run_idx").on(table.runId),
    index("run_event_step_idx").on(table.runStepId, table.id),
    index("run_event_at_idx").on(table.at),
    check("run_event_type_check", sql`${table.type} in (${oneOf(RUN_EVENT_TYPES)})`),
    check("run_event_code_check", sql`${table.code} ~ '^\\w{1,40}$'`),
  ],
);

/** What stays of events older than 12 months. */
export const runEventDaily = pgTable(
  "run_event_daily",
  { siteId: siteId(), day: date("day").notNull(), type: text("type", { enum: RUN_EVENT_TYPES }).notNull(), count: integer("count").notNull() },
  (table) => [primaryKey({ columns: [table.siteId, table.day, table.type] })],
);

/** The next planned run of a kind. Starting it takes the row away in the same transaction, so it starts once. */
export const runPlan = pgTable("run_plan", { siteId: siteId(), kind: text("kind", { enum: RUN_KINDS }).notNull(), startsAt: instant("starts_at").notNull() }, (table) => [
  primaryKey({ columns: [table.siteId, table.kind] }),
  index("run_plan_starts_idx").on(table.startsAt),
  check("run_plan_kind_check", sql`${table.kind} in (${oneOf(RUN_KINDS)})`),
]);

export const CHANGED_FIELDS = ["title", "description", "canonical", "price", "jsonld", "robots", "sitemap", "date"] as const;
/** What reading a changed page again said: `codes` name what is wrong, `stale` the pages that still say the old thing. `once`: one reading saw it, unconfirmed; `done`: it is not read again. */
export type ChangeCheck = { at: string; ok: boolean; codes: string[]; stale: string[]; once?: true; done?: true };

/** Something changed on the measured website. The one record every chart, comparison and reaction refers to. */
export const siteChange = pgTable(
  "site_change",
  {
    id: id(),
    siteId: siteId(),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    at: instant("at").notNull(),
    /** What of the page is different. Null: a change somebody described. */
    field: text("field", { enum: CHANGED_FIELDS }),
    before: text("before"),
    after: text("after"),
    planned: boolean("planned").notNull(),
    note: text("note"),
    /** When a member said whether it was planned. Null: nobody has. */
    markedAt: instant("marked_at"),
    markedBy: text("marked_by").references(() => user.id),
    /** Null: the page was not read again yet. */
    checked: jsonb("checked").$type<ChangeCheck>(),
  },
  (table) => [index("site_change_site_idx").on(table.siteId, table.at), check("site_change_field_check", sql`${table.field} in (${oneOf(CHANGED_FIELDS)})`)],
);

export const OUTAGE_AGENTS = ["browser", "bot"] as const;
/** What a visit from a second place saw, as `readVisit` tells it. */
export const SECOND_VISITS = ["blocked", "no_block_seen", "unknown"] as const;

/** The home page did not answer. One failed visit opens a row, the second in a row confirms it, the first answer ends it. */
export const siteOutage = pgTable(
  "site_outage",
  {
    id: id(),
    siteId: siteId(),
    agent: text("agent", { enum: OUTAGE_AGENTS }).notNull(),
    since: instant("since").notNull(),
    confirmedAt: instant("confirmed_at"),
    until: instant("until"),
    status: integer("status"),
    problem: text("problem"),
    /** Null: seen from one place only. */
    second: text("second", { enum: SECOND_VISITS }),
  },
  (table) => [
    uniqueIndex("site_outage_open_idx").on(table.siteId, table.agent).where(sql`until is null`),
    index("site_outage_site_idx").on(table.siteId, table.since),
    check("site_outage_agent_check", sql`${table.agent} in (${oneOf(OUTAGE_AGENTS)})`),
    check("site_outage_problem_check", sql`${table.problem} ~ '^\\w{1,40}$'`),
    check("site_outage_second_check", sql`${table.second} in (${oneOf(SECOND_VISITS)})`),
  ],
);

/** When a member opened the site last, and the time before: what is new is counted from there. */
export const siteVisit = pgTable(
  "site_visit",
  {
    siteId: siteId(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    seenAt: instant("seen_at").notNull(),
    prevAt: instant("prev_at"),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.userId] })],
);

export const EVIDENCE_LABELS = ["confirmed", "hypothesis", "needs_access"] as const;
export const STRENGTHS = ["strong", "medium", "cheap"] as const;
/** Who takes a finding: a task, another feature as its input, or the report as evidence. */
export const RECEIVERS = ["task", "input", "report"] as const;

/** What is wrong or known, with its evidence: each label asks for its own record and allows no other. */
export const finding = pgTable(
  "finding",
  {
    id: id(),
    siteId: siteId(),
    runId: uuid("run_id").references(() => run.id, { onDelete: "cascade" }),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    firmId: uuid("firm_id").references(() => firm.id, { onDelete: "cascade" }),
    /** 1 index, 2 candidate, 3 fetch, 4 understanding, 5 citation. */
    stage: smallint("stage").notNull(),
    strength: text("strength", { enum: STRENGTHS }).notNull(),
    receiver: text("receiver", { enum: RECEIVERS }).notNull(),
    /** What was found, as a short name of its text; the names and numbers in that text are in `details`. */
    code: text("code").notNull(),
    details: jsonb("details").$type<Record<string, unknown>>().default({}).notNull(),
    evidence: text("evidence", { enum: EVIDENCE_LABELS }).notNull(),
    tool: text("tool"),
    measuredAt: instant("measured_at"),
    /** Location, language, device: what the measurement was made with. */
    parameters: jsonb("parameters").$type<Record<string, unknown>>(),
    rawResponseId: uuid("raw_response_id"),
    /** What would confirm a hypothesis. */
    confirmedBy: text("confirmed_by"),
    missingAccess: text("missing_access"),
    createdAt: createdAt(),
  },
  (table) => [
    index("finding_site_idx").on(table.siteId, table.stage),
    check("finding_code_check", sql`${table.code} ~ '^\\w{1,40}$'`),
    check("finding_stage_check", sql`${table.stage} between 1 and 5`),
    check("finding_strength_check", sql`${table.strength} in (${oneOf(STRENGTHS)})`),
    check("finding_receiver_check", sql`${table.receiver} in (${oneOf(RECEIVERS)})`),
    check(
      "finding_evidence_check",
      sql`case ${table.evidence}
        when 'confirmed' then length(trim(${table.tool})) > 0 and num_nulls(${table.tool}, ${table.measuredAt}, ${table.parameters}, ${table.rawResponseId}) = 0 and num_nonnulls(${table.confirmedBy}, ${table.missingAccess}) = 0
        when 'hypothesis' then length(trim(${table.confirmedBy})) > 0 and ${table.confirmedBy} is not null and num_nonnulls(${table.tool}, ${table.measuredAt}, ${table.parameters}, ${table.rawResponseId}, ${table.missingAccess}) = 0
        when 'needs_access' then length(trim(${table.missingAccess})) > 0 and ${table.missingAccess} is not null and num_nonnulls(${table.tool}, ${table.measuredAt}, ${table.parameters}, ${table.rawResponseId}, ${table.confirmedBy}) = 0
        else false end`,
    ),
  ],
);
