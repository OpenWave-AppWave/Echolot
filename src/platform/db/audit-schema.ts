import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf } from "./auth-schema";
import { providerCall, rawResponse } from "./provider-schema";
import { page, run, site } from "./site-schema";

/**
 * What was asked for. `page`: a page under some name. `file`, `sitemap`: files for robots. `missing`: an address that does not
 * exist. `variant`: the home page by http or under the other host. `markdown`, `accept`: a page asked for as Markdown.
 * The rest comes from the provider: `plain`, `js`: a page without and with JavaScript, `plain_text`, `js_text`: its text,
 * `second_place`: the home page under the name of a bot, `search`: other copies of the website in the index.
 */
export const PROBE_KINDS = ["page", "file", "sitemap", "missing", "variant", "markdown", "accept", "plain", "js", "plain_text", "js_text", "second_place", "search"] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];

/** One request of the audit and what came back. A failed one is a row too: what was not read is not "in order". */
export const siteProbe = pgTable(
  "site_probe",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => run.id, { onDelete: "cascade" }),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: PROBE_KINDS }).notNull(),
    address: text("address").notNull(),
    /** Under whose name: a browser, or a bot. */
    agent: text("agent").default("browser").notNull(),
    /** Where the redirects ended. */
    finalAddress: text("final_address"),
    statusCode: integer("status_code"),
    problem: text("problem"),
    /** What was read out of the answer. It can be computed again from the raw one. */
    facts: jsonb("facts").$type<Record<string, unknown>>().default({}).notNull(),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    callId: uuid("call_id").references(() => providerCall.id, { onDelete: "set null" }),
    at: instant("at").notNull(),
  },
  (table) => [
    unique("site_probe_once").on(table.runId, table.kind, table.address, table.agent),
    index("site_probe_site_idx").on(table.siteId, table.at),
    index("site_probe_page_idx").on(table.pageId, table.at),
    check("site_probe_kind_check", sql`${table.kind} in (${oneOf(PROBE_KINDS)})`),
    check("site_probe_problem_check", sql`${table.problem} ~ '^\\w{1,40}$'`),
  ],
);

/** When a website was last asked for something, by any process: it is never asked twice within a second. */
export const websiteTurn = pgTable("website_turn", { host: text("host").primaryKey(), at: instant("at").notNull() });
