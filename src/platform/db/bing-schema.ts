import { sql } from "drizzle-orm";
import { check, date, index, integer, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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
