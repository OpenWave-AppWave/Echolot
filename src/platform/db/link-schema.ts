import { sql } from "drizzle-orm";
import { boolean, check, date, jsonb, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import type { SourceType } from "./answer-kinds";
import { instant, oneOf, user } from "./auth-schema";
import { site } from "./site-schema";

/** `todo`, `sent` and `dropped` are what a person says. `linked` and `gone` are only what the app saw on the page itself. */
export const PLACE_STATES = ["todo", "sent", "linked", "gone", "dropped"] as const;
export type PlaceState = (typeof PLACE_STATES)[number];
export const DROP_REASONS = ["refused", "no_answer", "not_for_us", "wants_payment", "competitor", "other"] as const;
export type DropReason = (typeof DROP_REASONS)[number];

/** Why the firm should be on a website. Each comes from a stored reading. */
export type PlaceReason =
  /** Pages that link to an address of ours. Whether that address works is seen by our own visit. */
  | { code: "dead"; pages: { url: string; to: string }[]; at: string }
  /** Pages that write about the firm, as the provider's database knows them. */
  | { code: "mention"; pages: { url: string; title: string | null }[]; at: string }
  /** Buying answers with a search that rest on it and do not name the firm, `of` all that could be read. */
  | { code: "cited"; urls: string[]; answers: number; of: number; type: SourceType; at: string }
  /** It wrote about so many competitors. */
  | { code: "press"; url: string; title: string | null; firms: number; at: string }
  /** It links to so many competitors and not to us. */
  | { code: "rivals"; firms: number; at: string };
export type PlaceReasonCode = PlaceReason["code"];

/** `REL` that change what a link means for a search engine. */
export const LINK_KINDS = ["nofollow", "ugc", "sponsored"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];
/** What our own visit saw on one page. `dead_link`: the link leads to an address of ours that answers 404 or 410. A page with a working and a dead link gives both. */
export type PlaceSeen = { url: string } & (
  | { outcome: "link" | "dead_link"; to: string; kinds: LinkKind[] }
  | { outcome: "no_link"; /** Whether the page writes the name of the firm. */ names: boolean }
  /** The page itself is gone. */
  | { outcome: "missing" }
  | { outcome: "unread"; why: string }
);
/** `linkAt`: the page on which the link was last seen. Only that page can say later that it is gone. */
export type PlaceCheck = { at: string; pages: PlaceSeen[]; linkAt?: string | null };

/** A website where the firm should be, once per site and host. The list of links, the page of competitors and the tasks read the same row. */
export const place = pgTable(
  "place",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    host: text("host").notNull(),
    /** The strongest first; empty when the newest measurement gives none any more. */
    reasons: jsonb("reasons").$type<PlaceReason[]>().default([]).notNull(),
    state: text("state", { enum: PLACE_STATES }).default("todo").notNull(),
    dropReason: text("drop_reason", { enum: DROP_REASONS }),
    note: text("note"),
    /** When the person wants to come back to it. */
    nextOn: date("next_on", { mode: "string" }),
    /** Where the link should stand, when a person knows it better than the reasons do. */
    pageUrl: text("page_url"),
    isPaid: boolean("is_paid").default(false).notNull(),
    /** The message as a person corrected it. Null: the one that code writes. */
    draft: text("draft"),
    checked: jsonb("checked").$type<PlaceCheck>(),
    /** The first of the readable visits that found no link where one was. */
    missedAt: instant("missed_at"),
    /** Who changed the state, and when. Null: the app did. */
    changedById: text("changed_by_id").references(() => user.id, { onDelete: "set null" }),
    changedAt: instant("changed_at").defaultNow().notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    unique("place_host_key").on(table.siteId, table.host),
    check("place_state_check", sql`${table.state} in (${oneOf(PLACE_STATES)})`),
    check("place_drop_check", sql`(${table.state} = 'dropped') = (${table.dropReason} is not null) and ${table.dropReason} in (${oneOf(DROP_REASONS)})`),
  ],
);
