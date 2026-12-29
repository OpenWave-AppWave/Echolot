import { sql } from "drizzle-orm";
import { bigint, boolean, check, date, index, inet, pgTable, primaryKey, smallint, text, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf } from "./auth-schema";
import { site } from "./site-schema";

// Visits of bots as the logs of the website's server hold them. A line of a person is never stored.

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

/** What was fetched. `file`: scripts, pictures, sitemaps and the like, which are no pages. */
export const HIT_KINDS = ["page", "markdown", "llms", "robots", "file"] as const;
export type HitKind = (typeof HIT_KINDS)[number];
export const HIT_SOURCES = ["server", "app", "wordpress", "upload"] as const;
export type HitSource = (typeof HIT_SOURCES)[number];
/** `spoofed`: the name of a bot from an address that its owner does not list. `unverified`: nobody can tell. */
export const VERDICTS = ["verified", "unverified", "spoofed"] as const;
export type HitVerdict = (typeof VERDICTS)[number];

/** One line of a log. The hash makes the same line from a second file, or from another source, the same visit. */
export const botHit = pgTable(
  "bot_hit",
  {
    siteId: siteId(),
    hash: text("hash").notNull(),
    at: instant("at").notNull(),
    receivedAt: instant("received_at").defaultNow().notNull(),
    /** Null: the log does not name it, and a member said it is this website's. */
    host: text("host"),
    bot: text("bot").notNull(),
    kind: text("kind", { enum: HIT_KINDS }).notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    status: smallint("status"),
    bytes: bigint("bytes", { mode: "number" }),
    /** The answer came from a cache, as its headers say. Null: the log does not hold them. */
    fromCache: boolean("from_cache"),
    userAgent: text("user_agent").notNull(),
    /** Of the bot, kept so that the verdict can be reached again. Null after 30 days when nobody confirmed it. */
    ip: inet("ip"),
    /** A proxy passed the address on; the connection came from another one. */
    isForwarded: boolean("is_forwarded").default(false).notNull(),
    source: text("source", { enum: HIT_SOURCES }).notNull(),
    verdict: text("verdict", { enum: VERDICTS }).notNull(),
    /** When the list of addresses that the verdict rests on was read. */
    listAt: instant("list_at"),
    /** When the name of the address was asked for last. */
    checkedAt: instant("checked_at"),
    /** The visit that a member asked for to prove the connection. Nobody was sent by it, so it is no live visit. */
    isTest: boolean("is_test").default(false).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.siteId, table.hash] }),
    index("bot_hit_site_idx").on(table.siteId, table.at),
    index("bot_hit_doubt_idx").on(table.bot, table.ip).where(sql`verdict <> 'verified'`),
    index("bot_hit_at_idx").on(table.at),
    check("bot_hit_kind_check", sql`${table.kind} in (${oneOf(HIT_KINDS)})`),
    check("bot_hit_source_check", sql`${table.source} in (${oneOf(HIT_SOURCES)})`),
    check("bot_hit_verdict_check", sql`${table.verdict} in (${oneOf(VERDICTS)})`),
    check("bot_hit_agent_check", sql`length(${table.userAgent}) <= 512`),
  ],
);

/** A day of the site's time zone that a log holds any line of. Without one there is no data, which is not the same as no visit. */
export const logDay = pgTable("log_day", { siteId: siteId(), day: date("day").notNull(), receivedAt: instant("received_at").notNull() }, (table) => [primaryKey({ columns: [table.siteId, table.day] })]);

/** What may send lines by itself, with a token. */
export const LIVE_SOURCES = ["server", "app", "wordpress"] as const satisfies HitSource[];
export type LiveSource = (typeof LIVE_SOURCES)[number];
/** The one sender of a site. It is there as long as its token works; only the SHA-256 of the token is stored. */
export const logSource = pgTable(
  "log_source",
  {
    siteId: siteId().primaryKey(),
    kind: text("kind", { enum: LIVE_SOURCES }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The last time this token was used, with lines or without. Null: never. */
    heartbeatAt: instant("heartbeat_at"),
    /** The last time a line of a bot came with it. */
    lineAt: instant("line_at"),
    /** What the sender on a server says of the log it reads: when it was written last, and how much of it was not sent yet. Null: it did not say, or the log is gone. */
    writtenAt: instant("written_at"),
    backlogBytes: bigint("backlog_bytes", { mode: "number" }),
    /** When a member began to wait for a visit of ChatGPT. */
    testStartedAt: instant("test_started_at"),
    /** The last time lines were dropped because their day was full. */
    limitedAt: instant("limited_at"),
    /** The newest lines came from the future: the clock of the sender is ahead. Null once they no longer do. */
    clockAheadAt: instant("clock_ahead_at"),
    /** The last batch with visits of bots of which none could be taken: that day is not one without bots. */
    lostAt: instant("lost_at"),
  },
  (table) => [check("log_source_kind_check", sql`${table.kind} in (${oneOf(LIVE_SOURCES)})`)],
);

/** The hours in which the sender gave a sign of life: an hour without one is not an hour without bots. */
export const logAlive = pgTable("log_alive", { siteId: siteId(), hour: instant("hour").notNull() }, (table) => [primaryKey({ columns: [table.siteId, table.hour] })]);

/** The addresses that the owner of a bot publishes, as they were read last. */
export const botAddressList = pgTable(
  "bot_address_list",
  {
    name: text("name").primaryKey(),
    /** Null: it was never read. */
    ranges: text("ranges").array(),
    readAt: instant("read_at"),
    triedAt: instant("tried_at").notNull(),
    /** Why the last try failed; the ranges of the one before stay. */
    error: text("error"),
  },
  (table) => [check("bot_address_list_read_check", sql`(${table.ranges} is null) = (${table.readAt} is null)`), check("bot_address_list_error_check", sql`${table.error} ~ '^\\w{1,40}$'`)],
);
