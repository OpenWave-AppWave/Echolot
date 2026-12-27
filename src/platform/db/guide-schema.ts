import { sql } from "drizzle-orm";
import { check, integer, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { instant } from "./auth-schema";
import { site } from "./site-schema";

/** The step a tutorial was left at, so that another device goes on from there. Whether it is done is never stored here. */
export const guideStep = pgTable(
  "guide_step",
  {
    /** Null: a tutorial of the instance. */
    siteId: uuid("site_id").references(() => site.id, { onDelete: "cascade" }),
    guide: text("guide").notNull(),
    step: integer("step").notNull(),
    at: instant("at").defaultNow().notNull(),
  },
  (table) => [unique("guide_step_once").on(table.siteId, table.guide).nullsNotDistinct(), check("guide_step_step_check", sql`${table.step} between 1 and 5`)],
);
