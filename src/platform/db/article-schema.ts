import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, user } from "./auth-schema";
import { topic } from "./question-schema";
import { page, site } from "./site-schema";

/** `asking`: a person answers. `draft`: a text to correct. `published`: the app saw it on the website. */
export const ARTICLE_STATES = ["asking", "draft", "approved", "published", "closed"] as const;
export type ArticleState = (typeof ARTICLE_STATES)[number];
/** Those a person works on; at most three on one website. */
export const IN_WORK = ["asking", "draft", "approved"] as const;
export const CLOSE_REASONS = ["no_experience", "answered_elsewhere", "not_for_us", "other"] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

/** A question to a person. `case` asks for the firm's own experience; the others are those of the brief. */
export type ArticleAsk = { key: string; answer: string | null; /** They said that they do not know. */ isUnknown: boolean };
/** An outside page and the sentence on it that holds a claim. `state`: what our own visit found. */
export type ArticleSource = { id: string; url: string; quote: string; state: "waiting" | "found" | "missing" | "unread"; at: string | null };
/** What the reading of the model holds against the text that had this fingerprint. */
export type ArticleReading = { of: string; at: string; claims: { sentence: string; why: "no_source" | "says_more" | "about_other" | "puts_us_first" }[] };
/** A sentence for which a person vouches. */
export type Vouched = { sentence: string; by: string; at: string };
/** The last look for the text on the website. */
export type ArticleSeen = {
  url: string; at: string;
  outcome: "found" | "elsewhere" | "missing" | "unread";
  /** Sentences of the text that do not stand there word for word. */
  differs: string[];
  /** What the page says to machines; null when it was not read. */
  checks: { isIndexable: boolean; isCanonical: boolean; hasData: boolean } | null;
};
export const VERDICT_DAYS = [28, 90] as const;
/** `days`: how many were read. */
export type Counted = { count: number; days: number };
/** A figure is null when there is no data. */
export type ArticleFigures = { index: "in" | "out" | null; /** Whether a phrase of the question stands in the first ten. */ firstTen: { hits: number; of: number } | null; clicks: Counted | null; cited: { hits: number; of: number } | null; visits: Counted | null };
export type ArticleVerdict = { day: (typeof VERDICT_DAYS)[number]; at: string; word: "works" | "too_early" | "improve" | "join" | "unknown"; why: "gone" | "not_indexed" | "not_seen" | null; /** The other page of ours. */ with: string | null; figures: ArticleFigures };

/** An article that answers one question of customers. The app writes a draft and never publishes. */
export const article = pgTable(
  "article",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    topicId: uuid("topic_id").notNull().references(() => topic.id, { onDelete: "cascade" }),
    state: text("state", { enum: ARTICLE_STATES }).default("asking").notNull(),
    /** Grows with every change of the text, so that two people do not write over each other. */
    version: integer("version").default(1).notNull(),
    asks: jsonb("asks").$type<ArticleAsk[]>().default([]).notNull(),
    sources: jsonb("sources").$type<ArticleSource[]>().default([]).notNull(),
    title: text("title"),
    description: text("description"),
    author: text("author"),
    body: text("body"),
    /** Facts of the register that the approved text rests on. */
    facts: jsonb("facts").$type<string[]>().default([]).notNull(),
    reading: jsonb("reading").$type<ArticleReading>(),
    vouched: jsonb("vouched").$type<Vouched[]>().default([]).notNull(),
    approvedAt: instant("approved_at"),
    approvedById: text("approved_by_id").references(() => user.id, { onDelete: "set null" }),
    /** Where a person says that it was published. */
    typedUrl: text("typed_url"),
    seen: jsonb("seen").$type<ArticleSeen>(),
    /** The text that the app saw on the website last. A correction is there only once nothing of it is left. */
    onSite: jsonb("on_site").$type<{ title: string; body: string }>(),
    pageId: uuid("page_id").references(() => page.id, { onDelete: "set null" }),
    publishedAt: instant("published_at"),
    /** Of every publication; `verdictsOf` gives those of the present one. */
    verdicts: jsonb("verdicts").$type<ArticleVerdict[]>().default([]).notNull(),
    closeReason: text("close_reason", { enum: CLOSE_REASONS }),
    closeNote: text("close_note"),
    changedById: text("changed_by_id").references(() => user.id, { onDelete: "set null" }),
    changedAt: instant("changed_at").defaultNow().notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    // One question, one address.
    uniqueIndex("article_of_topic").on(table.siteId, table.topicId).where(sql`${table.state} <> 'closed'`),
    check("article_state_check", sql`${table.state} in (${oneOf(ARTICLE_STATES)})`),
    check("article_close_check", sql`(${table.state} = 'closed') = (${table.closeReason} is not null) and ${table.closeReason} in (${oneOf(CLOSE_REASONS)})`),
    check("article_text_check", sql`${table.state} in ('asking', 'closed') or (${table.body} is not null and ${table.title} is not null)`),
  ],
);
