import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { instant, oneOf, ROLES, user } from "./auth-schema";

// Every table of the app is declared here or in auth-, site-, provider-, profile-, question-, answer-, reading-, audit-, content-, score-, google-, bing-, position-, listing-, log-, guide- and cycle-schema.ts;
// `pnpm db:generate` turns a change into a migration.
export * from "./auth-schema";
export * from "./site-schema";
export * from "./provider-schema";
export * from "./profile-schema";
export * from "./question-schema";
export * from "./answer-schema";
export * from "./reading-schema";
export * from "./audit-schema";
export * from "./content-schema";
export * from "./score-schema";
export * from "./google-schema";
export * from "./bing-schema";
export * from "./position-schema";
export * from "./listing-schema";
export * from "./link-schema";
export * from "./article-schema";
export * from "./log-schema";
export * from "./guide-schema";
export * from "./cycle-schema";

export const invite = pgTable(
  "invite",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    role: text("role", { enum: ROLES }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    createdById: text("created_by_id")
      .notNull()
      .references(() => user.id),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at").notNull(),
    acceptedAt: instant("accepted_at"),
    acceptedUserId: text("accepted_user_id").references(() => user.id),
    revokedAt: instant("revoked_at"),
    revokedById: text("revoked_by_id").references(() => user.id),
  },
  (table) => [
    // One open invite per email; expired open invites are revoked before a new one is created.
    uniqueIndex("invite_open_email_idx").on(table.email).where(sql`accepted_at is null and revoked_at is null`),
    check("invite_role_check", sql`${table.role} in (${oneOf(ROLES)})`),
  ],
);

/** A "forgot password" link: only the SHA-256 of the token is stored; one open link per member. */
export const passwordReset = pgTable(
  "password_reset",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at").notNull(),
  },
  (table) => [index("password_reset_user_idx").on(table.userId)],
);

export const ACCOUNT_EVENT_TYPES = [
  "member_created",
  "invite_created",
  "invite_accepted",
  "invite_revoked",
  "role_changed",
  "temporary_password_set",
  "temporary_password_ended",
  "member_deactivated",
  "member_reactivated",
  "password_reset_requested",
  "password_reset",
  "password_changed",
  "accounts_to_check",
  "smtp_saved",
  "smtp_removed",
  "smtp_unconfirmed",
  "smtp_confirmed",
  "job_retried",
  "site_removed",
  "tool_saved",
  "tool_removed",
  "tool_resumed",
] as const;
export type AccountEventType = (typeof ACCOUNT_EVENT_TYPES)[number];

/** Append-only: triggers in the migration reject UPDATE, DELETE and TRUNCATE. */
export const accountEvent = pgTable(
  "account_event",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type", { enum: ACCOUNT_EVENT_TYPES }).notNull(),
    actorId: text("actor_id").references(() => user.id),
    targetUserId: text("target_user_id").references(() => user.id),
    inviteId: uuid("invite_id").references(() => invite.id),
    email: text("email"),
    // The server and sender of system mail, the visitor's address of a reset, the roles of a change. Never a secret.
    detail: text("detail"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    check("account_event_type_check", sql`${table.type} in (${oneOf(ACCOUNT_EVENT_TYPES)})`),
    check("account_event_detail_check", sql`length(${table.detail}) <= 4000`),
    index("account_event_created_at_idx").on(table.createdAt),
    index("account_event_target_idx").on(table.targetUserId, table.createdAt),
  ],
);

export const APP_SETTINGS = ["system_smtp", "dataforseo", "dataforseo_balance", "tools_skipped", "openrouter", "google_account", "google_oauth", "reading_limit"] as const;

/** Settings of the whole instance, one JSON value each; secrets inside are sealed (`encryptSecret`). */
export const appSetting = pgTable(
  "app_setting",
  {
    name: text("name").primaryKey(),
    value: text("value").notNull(),
    updatedById: text("updated_by_id").references(() => user.id),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (table) => [check("app_setting_name_check", sql`${table.name} in (${oneOf(APP_SETTINGS)})`)],
);

/** One row the worker rewrites while it runs: since when it is silent when it does not. */
export const workerReport = pgTable(
  "worker_report",
  {
    id: integer("id").primaryKey().default(1),
    startedAt: instant("started_at").notNull(),
    reportedAt: instant("reported_at").notNull(),
  },
  (table) => [check("worker_report_one_row", sql`${table.id} = 1`)],
);

/**
 * The last error of each outside provider: its kind only, never what it answered. `pausedAt`: the error will not go away by
 * itself, so nothing asks this provider until a person acts.
 */
export const providerError = pgTable(
  "provider_error",
  {
    provider: text("provider").primaryKey(),
    code: text("code").notNull(),
    at: instant("at").defaultNow().notNull(),
    pausedAt: instant("paused_at"),
  },
  (table) => [check("provider_error_code_check", sql`${table.code} ~ '^\\w{1,40}$'`)],
);
