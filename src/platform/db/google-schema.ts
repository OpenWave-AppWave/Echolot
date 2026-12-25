import { sql } from "drizzle-orm";
import { check, date, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { page, site } from "./site-schema";

// What a site's Search Console and Google Analytics are read with. The state of a source stays in `site_source`.

export const GOOGLE_KINDS = ["gsc", "ga4"] as const;
export type GoogleKind = (typeof GOOGLE_KINDS)[number];

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

/** Lets a person without an account connect the Google data of one site, once. Only the SHA-256 of the token is stored. */
export const connectLink = pgTable(
  "connect_link",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: siteId(),
    tokenHash: text("token_hash").notNull().unique(),
    createdBy: text("created_by").notNull().references(() => user.id),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at").notNull(),
    /** The person finished: opening the link does not use it up. */
    usedAt: instant("used_at"),
    revokedAt: instant("revoked_at"),
  },
  (table) => [uniqueIndex("connect_link_open_idx").on(table.siteId).where(sql`used_at is null and revoked_at is null`)],
);

/** An account that somebody signed in with. The address way has no row: it reads as the instance's service account. */
export const googleGrant = pgTable("google_grant", {
  id: uuid("id").primaryKey().defaultRandom(),
  siteId: siteId(),
  email: text("email").notNull(),
  /** The refresh token, sealed for this row. */
  sealedToken: text("sealed_token").notNull(),
  /** Signed in through the site's connect link: an account of somebody outside the team. */
  linkId: uuid("link_id").references(() => connectLink.id, { onDelete: "set null" }),
  createdAt: instant("created_at").defaultNow().notNull(),
});

/** A property that was found: what the address can see of the site, kept from the last look. */
export type GoogleCandidate = { property: string; name: string; matches: boolean };
export type GoogleFacts = {
  /** What can be chosen. Of the address shared by all sites only what belongs to this one. */
  seen?: GoogleCandidate[];
  /** The account that signed in and waits for a property to be chosen. */
  grant?: string;
  /** Somebody disconnected: said so, and the worker does not look for access for it. */
  disconnected?: boolean;
  /** The account that signed in last and does not see the chosen property. */
  lacks?: string;
  /** Why the last look failed, and when it was. */
  code?: string | null;
  checkedAt?: string;
  /** The chosen property belongs to the site's address. */
  matches?: boolean;
};

/** What the reading of a property learned, beside its rows. */
export type GoogleSync = {
  /** The 16 months of history were read once: later readings take only the last days. */
  history?: boolean;
  /** Units of the reading that is under way that are stored. */
  done?: string[];
  /** Units whose report had more rows than are kept. */
  cut?: string[];
  /** Names of the key events set in the property. */
  keyEvents?: string[];
  sitemaps?: { path: string; errors: number; warnings: number; lastDownloaded: string | null }[];
};

export const googleSource = pgTable(
  "google_source",
  {
    siteId: siteId(),
    kind: text("kind", { enum: GOOGLE_KINDS }).notNull(),
    /** Null: read with the service account. Not cascading: a token in use is not deleted by itself. The migration defers the
        check to the end of the transaction, so that removing a site may empty the two tables in either order. */
    grantId: uuid("grant_id").references(() => googleGrant.id),
    property: text("property"),
    name: text("name"),
    timeZone: text("time_zone"),
    /** Until then the worker looks every hour whether access was given. */
    watchUntil: instant("watch_until"),
    retryAt: instant("retry_at"),
    dataUntil: date("data_until"),
    /** The property the stored rows come from: another one starts from nothing. */
    dataProperty: text("data_property"),
    sync: jsonb("sync").$type<GoogleSync>().default({}).notNull(),
    facts: jsonb("facts").$type<GoogleFacts>().default({}).notNull(),
    confirmedAt: instant("confirmed_at"),
    /** Who pressed Connect: nothing is connected without a person. Null: somebody with the site's connect link. */
    confirmedBy: text("confirmed_by").references(() => user.id),
  },
  (table) => [
    primaryKey({ columns: [table.siteId, table.kind] }),
    check("google_source_kind_check", sql`${table.kind} in ('gsc', 'ga4')`),
    check("google_source_property_check", sql`(${table.property} is null) = (${table.confirmedAt} is null) and (${table.grantId} is null or ${table.property} is not null)`),
  ],
);

// What was read from the two sources. Days are those of the property's time zone (Search Console: Pacific). A day or a key
// that is not here was not given by Google.

export const SEARCH_SCOPES = ["all", "ai"] as const;
export const SEARCH_GRAINS = ["total", "page", "query", "page_query", "country", "device"] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];
export type SearchGrain = (typeof SEARCH_GRAINS)[number];

/** `keys`: what the grain groups by, in its order (page before query). `ai`: AI Overviews and AI Mode, a slice of `all`. */
export const searchRow = pgTable(
  "search_row",
  {
    siteId: siteId(),
    day: date("day").notNull(),
    scope: text("scope", { enum: SEARCH_SCOPES }).notNull(),
    grain: text("grain", { enum: SEARCH_GRAINS }).notNull(),
    keys: jsonb("keys").$type<string[]>().notNull(),
    clicks: integer("clicks").notNull(),
    impressions: integer("impressions").notNull(),
    /** The generative AI scope has none. */
    position: doublePrecision("position"),
  },
  (table) => [
    // By the hash: an address and a query together may be longer than an index takes.
    uniqueIndex("search_row_once").on(table.siteId, table.grain, table.scope, table.day, sql`md5(${table.keys}::text)`),
    check("search_row_scope_check", sql`${table.scope} in (${oneOf(SEARCH_SCOPES)})`),
    check("search_row_grain_check", sql`${table.grain} in (${oneOf(SEARCH_GRAINS)})`),
  ],
);

/** `all`: every session of a day, so that a day without a session from AI is told from a day without data. */
export const ANALYTICS_REPORTS = ["all", "ai", "direct", "key_event"] as const;
export type AnalyticsReport = (typeof ANALYTICS_REPORTS)[number];

export const analyticsRow = pgTable(
  "analytics_row",
  {
    siteId: siteId(),
    day: date("day").notNull(),
    report: text("report", { enum: ANALYTICS_REPORTS }).notNull(),
    page: text("page").default("").notNull(),
    source: text("source").default("").notNull(),
    medium: text("medium").default("").notNull(),
    event: text("event").default("").notNull(),
    sessions: integer("sessions").default(0).notNull(),
    keyEvents: doublePrecision("key_events").default(0).notNull(),
  },
  (table) => [
    uniqueIndex("analytics_row_once").on(table.siteId, table.report, table.day, sql`md5(${table.page} || chr(1) || ${table.source} || chr(1) || ${table.medium} || chr(1) || ${table.event})`),
    check("analytics_row_report_check", sql`${table.report} in (${oneOf(ANALYTICS_REPORTS)})`),
  ],
);

/** What URL inspection said about a studied page on one day. */
export const pageInspection = pgTable(
  "page_inspection",
  {
    pageId: uuid("page_id").notNull().references(() => page.id, { onDelete: "cascade" }),
    siteId: siteId(),
    day: date("day").notNull(),
    /** Google's verdict: `PASS` is a page in the index. */
    verdict: text("verdict").notNull(),
    coverage: text("coverage"),
    lastCrawl: instant("last_crawl"),
    canonical: text("canonical"),
  },
  (table) => [primaryKey({ columns: [table.pageId, table.day] }), index("page_inspection_site_idx").on(table.siteId, table.day)],
);

export const TEST_STATES = ["pending", "arrived", "missing", "skipped"] as const;

/** The one visit a person makes to prove a connection. It is never counted as a customer. */
export const connectionTest = pgTable(
  "connection_test",
  {
    siteId: siteId(),
    startedAt: instant("started_at").defaultNow().notNull(),
    startedBy: text("started_by").references(() => user.id),
    status: text("status", { enum: TEST_STATES }).notNull(),
    arrivedAt: instant("arrived_at"),
    /** The session that arrived, to take it out of the figures. */
    day: date("day"),
    source: text("source"),
    page: text("page"),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.startedAt] }), check("connection_test_status_check", sql`${table.status} in (${oneOf(TEST_STATES)}) and (${table.status} = 'arrived') = (${table.day} is not null)`)],
);

/** How many customers of a month named an AI assistant when asked how they heard of the firm; typed in by a person. */
export const enquiryCount = pgTable(
  "enquiry_count",
  {
    siteId: siteId(),
    /** The first day of the month. */
    month: date("month").notNull(),
    count: integer("count").notNull(),
    by: text("by").references(() => user.id),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.month] }), check("enquiry_count_check", sql`${table.count} >= 0`)],
);

/** What a website depends on and no API shows: a person looks at it in the panel. */
export const PANEL_SETTINGS = ["gsc_ai", "cloudflare", "ga4", "listings", "wikidata"] as const;
export type PanelSetting = (typeof PANEL_SETTINGS)[number];

/** Somebody saw the setting as it should be, on that day. */
export const panelConfirmation = pgTable(
  "panel_confirmation",
  {
    siteId: siteId(),
    setting: text("setting", { enum: PANEL_SETTINGS }).notNull(),
    at: instant("at").defaultNow().notNull(),
    by: text("by").notNull().references(() => user.id),
  },
  (table) => [primaryKey({ columns: [table.siteId, table.setting] }), check("panel_confirmation_setting_check", sql`${table.setting} in (${oneOf(PANEL_SETTINGS)})`)],
);

/** Whether what is stored belongs to the chosen property, or to the one that was chosen until it was disconnected. */
export const isHeld = (row: { property: string | null; dataProperty: string | null } | null | undefined) => !!row && (!row.property || row.property === row.dataProperty);
