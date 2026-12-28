import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { providerCall } from "./provider-schema";
import { phrase } from "./question-schema";
import { site } from "./site-schema";

// Where the website stands in Google and in Maps, day by day, for the phrases a person chose.

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

/** People who type the first want to buy; those who type the second want to know. */
export const PURPOSES = ["offer", "advice"] as const;
export type Purpose = (typeof PURPOSES)[number];

/**
 * A phrase read again and again in one place. The place never changes: a firm that moved gets a new row, and with it a new history.
 * The text, the language, the source and the service stay in `phrase`.
 */
export const followedPhrase = pgTable(
  "followed_phrase",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    phraseId: uuid("phrase_id").notNull().references(() => phrase.id, { onDelete: "cascade" }),
    siteId: siteId(),
    purpose: text("purpose", { enum: PURPOSES }).notNull(),
    /** Null: read for the whole country. */
    city: text("city"),
    locationCode: integer("location_code").notNull(),
    /** Of the list that point zero stands on: a person does not end it after that. */
    core: boolean("core").notNull(),
    /** Read in Maps too, when the firm serves a place. */
    onMaps: boolean("on_maps").notNull(),
    addedBy: text("added_by").notNull().references(() => user.id),
    addedAt: instant("added_at").defaultNow().notNull(),
    endedAt: instant("ended_at"),
  },
  (table) => [
    unique("followed_phrase_place_unique").on(table.phraseId, table.locationCode),
    uniqueIndex("followed_phrase_active_idx").on(table.phraseId).where(sql`ended_at is null`),
    index("followed_phrase_site_idx").on(table.siteId),
    check("followed_phrase_purpose_check", sql`${table.purpose} in (${oneOf(PURPOSES)})`),
    check("followed_phrase_maps_check", sql`not ${table.onMaps} or ${table.purpose} = 'offer'`),
  ],
);

export const SURFACES = ["google", "maps"] as const;
/** How many places are read. */
export const PLACES_READ = 20;

/** One phrase on one day of the site. A day without a row was not read, which is the same as a row with a problem: a gap. */
/** `unread`: the answer it would come from is gone or cannot be read. */
export type TopHosts = { organic: Record<string, number>; paid: string[] } | { unread: true };
export const positionReading = pgTable(
  "position_reading",
  {
    followedId: uuid("followed_id").notNull().references(() => followedPhrase.id, { onDelete: "cascade" }),
    surface: text("surface", { enum: SURFACES }).notNull(),
    /** Of the site's time zone: the day the run was started for. */
    day: date("day").notNull(),
    siteId: siteId(),
    /** Null without a problem: read, and the website is in none of the 20 places. */
    rank: smallint("rank"),
    url: text("url"),
    /** Our other pages in the same results. Null: not kept, as before this was read, or a gap. */
    otherUrls: text("other_urls").array(),
    /** The firm stands among the listings that Google shows with the results. Null: not known. */
    inPack: boolean("in_pack"),
    /** Why there is no reading, as a short name of its text. */
    problem: text("problem"),
    /** How far down the results were read. Null: there was nothing to count. */
    depth: smallint("depth"),
    /** Who stood in the same results: the best place of each website, and those that paid. Null: not kept yet. */
    top: jsonb("top").$type<TopHosts>(),
    callId: uuid("call_id").references(() => providerCall.id, { onDelete: "set null" }),
    /** The run that read it: a later run of the same day does not ask for this phrase again. */
    runId: uuid("run_id"),
  },
  (table) => [
    primaryKey({ columns: [table.followedId, table.surface, table.day] }),
    index("position_reading_site_idx").on(table.siteId, table.surface, table.day),
    index("position_reading_call_idx").on(table.callId),
    check("position_reading_surface_check", sql`${table.surface} in (${oneOf(SURFACES)})`),
    check("position_reading_rank_check", sql`${table.rank} between 1 and ${sql.raw(String(PLACES_READ))}`),
    check("position_reading_found_check", sql`num_nulls(${table.rank}, ${table.url}) <> 1`),
    check("position_reading_problem_check", sql`${table.problem} is null or (${table.problem} ~ '^\\w{1,40}$' and num_nonnulls(${table.rank}, ${table.url}, ${table.inPack}) = 0)`),
  ],
);
