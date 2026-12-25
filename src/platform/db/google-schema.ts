import { sql } from "drizzle-orm";
import { check, date, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { instant, user } from "./auth-schema";
import { site } from "./site-schema";

// What a site's Search Console and Google Analytics are read with. The state of a source stays in `site_source`.

export const GOOGLE_KINDS = ["gsc", "ga4"] as const;
export type GoogleKind = (typeof GOOGLE_KINDS)[number];

const siteId = () => uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" });

/** An account that somebody signed in with. The address way has no row: it reads as the instance's service account. */
export const googleGrant = pgTable("google_grant", {
  id: uuid("id").primaryKey().defaultRandom(),
  siteId: siteId(),
  email: text("email").notNull(),
  /** The refresh token, sealed for this row. */
  sealedToken: text("sealed_token").notNull(),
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
    facts: jsonb("facts").$type<GoogleFacts>().default({}).notNull(),
    confirmedAt: instant("confirmed_at"),
    /** Who pressed Connect: nothing is connected without a person. */
    confirmedBy: text("confirmed_by").references(() => user.id),
  },
  (table) => [
    primaryKey({ columns: [table.siteId, table.kind] }),
    check("google_source_kind_check", sql`${table.kind} in ('gsc', 'ga4')`),
    check("google_source_property_check", sql`(${table.property} is null) = (${table.confirmedAt} is null) and (${table.grantId} is null or ${table.property} is not null)`),
  ],
);
