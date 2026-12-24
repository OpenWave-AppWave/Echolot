import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { modelCall, providerCall, rawResponse } from "./provider-schema";
import { page, run, site } from "./site-schema";

// What the app read on a website and what it knows about the firm behind it.

const id = () => uuid("id").primaryKey().defaultRandom();
const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

/** `html`, `robots`, `sitemap`: our own request. `plain`, `js`: the text as the provider reads it, without and with JavaScript. */
export const READING_KINDS = ["html", "robots", "sitemap", "plain", "js"] as const;
export type ReadingKind = (typeof READING_KINDS)[number];

/** One reading of one address in one run, with its evidence. A failed one is a row too: "not read" is not "nothing there". */
export const pageReading = pgTable(
  "page_reading",
  {
    id: id(),
    siteId: siteId(),
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    how: text("how", { enum: READING_KINDS }).notNull(),
    statusCode: integer("status_code"),
    /** Why nothing here may be used; null when it may. */
    problem: text("problem"),
    /** How many words a person can read there. */
    words: integer("words"),
    title: text("title"),
    /** Statements the model proposed from it that do not stand on the page. */
    droppedClaims: integer("dropped_claims"),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    callId: uuid("call_id").references(() => providerCall.id, { onDelete: "set null" }),
    /** When it was read, not when it was stored. */
    at: instant("at").notNull(),
  },
  (table) => [
    unique("page_reading_once").on(table.runId, table.address, table.how),
    index("page_reading_site_idx").on(table.siteId, table.at),
    index("page_reading_page_idx").on(table.pageId, table.at),
    check("page_reading_how_check", sql`${table.how} in (${oneOf(READING_KINDS)})`),
    check("page_reading_problem_check", sql`${table.problem} ~ '^\\w{1,40}$'`),
  ],
);

export const PROPOSAL_FIELDS = ["profile", "technologies", "domain_age", "listing", "brand_search", "competitors"] as const;
export type ProposalField = (typeof PROPOSAL_FIELDS)[number];

/** What the last recognition proposes for the profile. A person confirms it into `site`, `page` and `firm`; it never gets there by itself. */
export const siteProposal = pgTable(
  "site_proposal",
  {
    siteId: siteId(),
    field: text("field", { enum: PROPOSAL_FIELDS }).notNull(),
    value: jsonb("value").$type<unknown>().notNull(),
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.field] }), check("site_proposal_field_check", sql`${table.field} in (${oneOf(PROPOSAL_FIELDS)})`)],
);

export const FACT_TYPES = ["name", "person", "address", "phone", "email", "hours", "service", "price", "timeline", "number", "differentiator", "not_done", "client", "education", "event"] as const;
export type FactType = (typeof FACT_TYPES)[number];
export const FACT_SOURCES = ["site", "owner", "document"] as const;
export type FactSource = (typeof FACT_SOURCES)[number];

/**
 * The register of facts about the firm: the only truth answers and texts are compared with. A fact is closed, never deleted, so
 * that whatever once referred to it still can.
 */
export const fact = pgTable(
  "fact",
  {
    id: id(),
    siteId: siteId(),
    type: text("type", { enum: FACT_TYPES }).notNull(),
    /** What it is about, such as the service a price belongs to. */
    subject: text("subject"),
    value: text("value").notNull(),
    source: text("source", { enum: FACT_SOURCES }).notNull(),
    /** From the site: the sentence as it stands there, the page, and the reading it was found in. */
    quote: text("quote"),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    pageReadingId: uuid("page_reading_id").references(() => pageReading.id, { onDelete: "set null" }),
    /** Which answer of the model proposed it; null when code found it. */
    modelCallId: uuid("model_call_id").references(() => modelCall.id, { onDelete: "set null" }),
    /** Whether the structured data of the page says it too; null when that was not read. */
    inStructuredData: boolean("in_structured_data"),
    /** From the owner or a document: which answer or document, and its date. */
    reference: text("reference"),
    sourceDate: date("source_date"),
    /** When somebody of the team noted that the owner confirms it. */
    confirmedAt: instant("confirmed_at"),
    confirmedBy: text("confirmed_by").references(() => user.id),
    since: instant("since").defaultNow().notNull(),
    until: instant("until"),
  },
  (table) => [
    index("fact_current_idx").on(table.siteId, table.type).where(sql`until is null`),
    index("fact_page_idx").on(table.pageId),
    check("fact_type_check", sql`${table.type} in (${oneOf(FACT_TYPES)})`),
    check("fact_value_check", sql`length(trim(${table.value})) > 0`),
    check(
      "fact_source_check",
      sql`case ${table.source}
        when 'site' then length(trim(${table.quote})) > 0 and num_nulls(${table.quote}, ${table.pageId}) = 0 and num_nonnulls(${table.reference}, ${table.sourceDate}) = 0
        when 'owner' then length(trim(${table.reference})) > 0 and num_nulls(${table.reference}, ${table.sourceDate}) = 0 and num_nonnulls(${table.quote}, ${table.pageId}, ${table.pageReadingId}, ${table.modelCallId}, ${table.inStructuredData}) = 0
        when 'document' then length(trim(${table.reference})) > 0 and num_nulls(${table.reference}, ${table.sourceDate}) = 0 and num_nonnulls(${table.quote}, ${table.pageId}, ${table.pageReadingId}, ${table.modelCallId}, ${table.inStructuredData}) = 0
        else false end`,
    ),
  ],
);
