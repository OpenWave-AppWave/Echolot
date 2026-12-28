import { sql } from "drizzle-orm";
import { check, index, jsonb, pgTable, primaryKey, smallint, text, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf } from "./auth-schema";
import { rawResponse } from "./provider-schema";
import { site } from "./site-schema";

/** What a model read in a review. Every quote stands in its text word for word: code checked it. */
export type ReviewRead = {
  topics: { label: string; quote: string; question: string | null }[];
  /** A service or a fact about the firm that the review names. */
  named: { kind: "service" | "fact"; value: string; quote: string }[];
};
/** Who worded a draft: the model, or code where the model may not or could not. */
export const DRAFTED_BY = ["model", "template"] as const;

/** A public review of the firm's own listing. Who wrote it is never stored: not the name, nor the picture, nor the profile. */
export const review = pgTable(
  "review",
  {
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    /** The provider's. */
    reviewId: text("review_id").notNull(),
    rating: smallint("rating").notNull(),
    at: instant("at").notNull(),
    /** As it was written, not translated. Null: stars without a word. */
    text: text("text"),
    language: text("language"),
    ownerAnswer: text("owner_answer"),
    answeredAt: instant("answered_at"),
    /** Null: no model read it yet, or its text changed since. */
    read: jsonb("read").$type<ReviewRead>(),
    draft: text("draft"),
    draftBy: text("draft_by", { enum: DRAFTED_BY }),
    rawResponseId: uuid("raw_response_id").references(() => rawResponse.id, { onDelete: "set null" }),
    readAt: instant("read_at").notNull(),
    /** Since when Google does not show it any more. */
    goneAt: instant("gone_at"),
  },
  (table) => [
    primaryKey({ columns: [table.siteId, table.reviewId] }),
    index("review_newest_idx").on(table.siteId, table.at),
    check("review_rating_check", sql`${table.rating} between 1 and 5`),
    check("review_draft_check", sql`(${table.draft} is null) = (${table.draftBy} is null) and ${table.draftBy} in (${oneOf(DRAFTED_BY)})`),
  ],
);
