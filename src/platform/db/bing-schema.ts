import { sql } from "drizzle-orm";
import { boolean, check, date, doublePrecision, index, integer, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { rawResponse } from "./provider-schema";
import { page, site } from "./site-schema";

// What a site's Bing Webmaster Tools are read with and what they gave. The state of the source stays in `site_source`.

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

export const bingSource = pgTable(
  "bing_source",
  {
    siteId: siteId().primaryKey(),
    /** The key of somebody's account at Bing, sealed for this site. Null: disconnected; what was read stays. */
    sealedKey: text("sealed_key"),
    /** The website as Bing knows it. The stored rows are of this one: another one starts from nothing. */
    siteUrl: text("site_url").notNull(),
    confirmedAt: instant("confirmed_at"),
    /** Null: somebody with the site's connect link. */
    confirmedBy: text("confirmed_by").references(() => user.id),
    /** The first day of the last week with data. */
    dataUntil: date("data_until"),
    retryAt: instant("retry_at"),
    /** Addresses that may still be submitted today and this month, as Bing said at that time. */
    quotaDay: integer("quota_day"),
    quotaMonth: integer("quota_month"),
    quotaReadAt: instant("quota_read_at"),
    /** Since when Bing is told about changed pages. Null: it is not. */
    submitSince: instant("submit_since"),
    /** When the list of submitted sitemaps was read. Null: never, which is not the same as none. */
    feedsReadAt: instant("feeds_read_at"),
  },
  (table) => [check("bing_source_key_check", sql`(${table.sealedKey} is null) = (${table.confirmedAt} is null)`)],
);

export const BING_GRAINS = ["query", "page"] as const;

/** One of the top queries or pages of one week. What is not here was not given by Bing, which is not a zero. */
export const bingRow = pgTable(
  "bing_row",
  {
    siteId: siteId(),
    grain: text("grain", { enum: BING_GRAINS }).notNull(),
    /** The day Bing gives for the week: its first. */
    day: date("day").notNull(),
    key: text("key").notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
  },
  (table) => [
    // By the hash: an address may be longer than an index takes.
    uniqueIndex("bing_row_once").on(table.siteId, table.grain, table.day, sql`md5(${table.key})`),
    check("bing_row_grain_check", sql`${table.grain} in (${oneOf(BING_GRAINS)})`),
  ],
);

/** The visits of Bing's robot to the website on one day. */
export const bingCrawl = pgTable(
  "bing_crawl",
  {
    siteId: siteId(),
    day: date("day").notNull(),
    crawled: integer("crawled").notNull(),
    errors: integer("errors"),
    /** Pages Bing counts in its index: one figure of the whole website, never said of a page. */
    known: integer("known"),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.day] })],
);

/** What Bing said about a studied page on one day. */
export const bingPage = pgTable(
  "bing_page",
  {
    pageId: uuid("page_id").notNull().references(() => page.id, { onDelete: "cascade" }),
    siteId: siteId(),
    day: date("day").notNull(),
    readAt: instant("read_at").notNull(),
    /** Null: Bing does not know the address. */
    discovered: instant("discovered"),
    /** Null: it never came. */
    lastCrawl: instant("last_crawl"),
    /** What it was answered then. */
    status: integer("status"),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.day] }), index("bing_page_site_idx").on(table.siteId, table.day)],
);

/** The title Bing shows for a page, as a person copied it from its panel: the API gives none. Never changed, so that a run is judged by what was known when it ended. */
export const bingTitle = pgTable(
  "bing_title",
  {
    pageId: uuid("page_id").notNull().references(() => page.id, { onDelete: "cascade" }),
    siteId: siteId(),
    at: instant("at").notNull(),
    by: text("by").notNull().references(() => user.id),
    said: text("said").notNull(),
    /** The title of the page itself, as it was read that day. */
    today: text("today").notNull(),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.at] }), index("bing_title_site_idx").on(table.siteId, table.at)],
);

/** A sitemap submitted in Bing, as the last reading gave it. */
export const bingFeed = pgTable(
  "bing_feed",
  {
    siteId: siteId(),
    url: text("url").notNull(),
    /** Bing's own word. */
    status: text("status"),
    submitted: instant("submitted"),
    /** Null: it never came for it. */
    lastCrawl: instant("last_crawl"),
    urls: integer("urls"),
  },
  (table) => [uniqueIndex("bing_feed_once").on(table.siteId, sql`md5(${table.url})`)],
);

/** How a site tells IndexNow about its changed addresses. */
export const indexNow = pgTable("indexnow", {
  siteId: siteId().primaryKey(),
  /** No secret: it stands in a file on the website for anybody to read. */
  key: text("key").notNull(),
  /** Null: nothing is sent. Changes from before are not told. */
  enabledAt: instant("enabled_at"),
  /** When somebody asked last for every address of the sitemap to be told. From before `enabledAt` it asks for nothing any more. */
  allAt: instant("all_at"),
  checkedAt: instant("checked_at"),
  /** Why nothing can be sent: what is wrong with the file, or a refusal of IndexNow. */
  problem: text("problem"),
  retryAt: instant("retry_at"),
  /** The last whole reading of the sitemap since it was switched on. */
  sitemapAt: instant("sitemap_at"),
  /** That reading left a part of the sitemap out. */
  sitemapPartly: boolean("sitemap_partly").default(false).notNull(),
}, (table) => [check("indexnow_key_check", sql`${table.key} ~ '^[a-zA-Z0-9-]{8,128}$'`), check("indexnow_problem_check", sql`${table.problem} ~ '^\\w{1,40}$'`)]);

/** The addresses of the website's sitemap, for noticing new ones. */
export const sitemapAddress = pgTable(
  "sitemap_address",
  {
    siteId: siteId(),
    url: text("url").notNull(),
    seenAt: instant("seen_at").notNull(),
    /** It came after the first reading. */
    isNew: boolean("is_new").notNull(),
  },
  (table) => [uniqueIndex("sitemap_address_once").on(table.siteId, sql`md5(${table.url})`)],
);

export const CHANNELS = ["bing", "indexnow"] as const;
export type Channel = (typeof CHANNELS)[number];

/** One address told to one search engine. A refused try is replaced by the next one of its channel; an accepted one stays. */
export const changeSubmission = pgTable(
  "change_submission",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: siteId(),
    /** Null: an address of the sitemap that is not a page of ours. */
    pageId: uuid("page_id").references(() => page.id, { onDelete: "cascade" }),
    channel: text("channel", { enum: CHANNELS }).notNull(),
    url: text("url").notNull(),
    /** The moment of the newest change it told about: a later one is told again. */
    covers: instant("covers").notNull(),
    /** Taken by the search engine, which is not the same as indexed. */
    accepted: boolean("accepted").notNull(),
    code: text("code"),
    /** What was answered, with its status. Null: nothing came. */
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    /** The same for the whole batch. */
    sentAt: instant("sent_at").notNull(),
  },
  (table) => [
    index("change_submission_site_idx").on(table.siteId, table.channel, table.sentAt),
    check("change_submission_channel_check", sql`${table.channel} in (${oneOf(CHANNELS)})`),
    check("change_submission_code_check", sql`${table.code} ~ '^\\w{1,40}$'`),
  ],
);

/** The three files of the AI Performance report: citations by day, the queries behind them, and the pages cited. */
export const COPILOT_REPORTS = ["daily", "queries", "pages"] as const;
export type CopilotReport = (typeof COPILOT_REPORTS)[number];

/** One file that a member exported from the report. Only the file of days says which days it is of; of the others a member did. */
export const copilotImport = pgTable(
  "copilot_import",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: siteId(),
    report: text("report", { enum: COPILOT_REPORTS }).notNull(),
    fromDay: date("from_day").notNull(),
    toDay: date("to_day").notNull(),
    /** Rows that were not there before, and days whose numbers another file had given differently. */
    added: integer("added").notNull(),
    changed: integer("changed").notNull(),
    at: instant("at").notNull(),
    by: text("by").notNull().references(() => user.id),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
  },
  (table) => [index("copilot_import_site_idx").on(table.siteId, table.report, table.at), check("copilot_import_report_check", sql`${table.report} in (${oneOf(COPILOT_REPORTS)})`), check("copilot_import_days_check", sql`${table.fromDay} <= ${table.toDay}`)],
);

/** A day has one row, of the newest file that holds it. A query or a page has one in every file: two files are never added. */
export const copilotRow = pgTable(
  "copilot_row",
  {
    importId: uuid("import_id").notNull().references(() => copilotImport.id, { onDelete: "cascade" }),
    siteId: siteId(),
    day: date("day"),
    /** The query or the page. Null for a day. */
    key: text("key"),
    citations: integer("citations").notNull(),
    /** Pages cited on the day. Null: the file did not say. */
    pages: integer("pages"),
    /** Percent of all citations for the query. Null: the file did not say. */
    share: doublePrecision("share"),
  },
  (table) => [
    uniqueIndex("copilot_row_day_once").on(table.siteId, table.day).where(sql`day is not null`),
    uniqueIndex("copilot_row_key_once").on(table.importId, sql`md5(${table.key})`).where(sql`key is not null`),
    check("copilot_row_kind_check", sql`num_nonnulls(${table.day}, ${table.key}) = 1`),
  ],
);
