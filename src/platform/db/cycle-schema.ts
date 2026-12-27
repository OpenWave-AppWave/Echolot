import { sql } from "drizzle-orm";
import { check, integer, pgTable, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant } from "./auth-schema";
import { site } from "./site-schema";

/** The tasks a round took when it opened. Its state, dates and verdicts are computed from what other tables keep. */
export const round = pgTable(
  "round",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id").notNull().references(() => site.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    taskIds: uuid("task_ids").array().notNull(),
    openedAt: instant("opened_at").defaultNow().notNull(),
    /** When the next one opened. */
    closedAt: instant("closed_at"),
  },
  (table) => [
    unique("round_number").on(table.siteId, table.number),
    uniqueIndex("round_open_idx").on(table.siteId).where(sql`closed_at is null`),
    check("round_number_check", sql`${table.number} >= 1`),
    check("round_tasks_check", sql`cardinality(${table.taskIds}) between 1 and 3`),
  ],
);
