import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { requestLocale } from "@/lib/locale";
import { db } from "@/platform/db/client";
import * as schema from "@/platform/db/schema";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./passwords";
import { confirmSignIn } from "./sign-in";
import { signInGuard, wrongPassword } from "./sign-in-guard";

export const auth = betterAuth({
  appName: "Echolot",
  database: drizzleAdapter(db, { provider: "pg", schema }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
  },
  // No cookie cache: the role and the access are read from the database on every request.
  session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60 * 24, cookieCache: { enabled: false } },
  rateLimit: { customRules: { "/sign-in/email": { window: 10, max: 3 } } },
  user: {
    // Never input: only the app's own code writes them.
    additionalFields: {
      role: { type: ["admin", "member"], required: true, defaultValue: "member", input: false },
      locale: { type: "string", required: false, input: false },
      mustChangePassword: { type: "boolean", required: true, defaultValue: false, input: false },
      deactivatedAt: { type: "date", required: false, input: false },
      lastSignInAt: { type: "date", required: false, input: false },
      reduceMotion: { type: "boolean", required: true, defaultValue: false, input: false },
    },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (session) => {
          const [member] = await db.select({ deactivatedAt: schema.user.deactivatedAt }).from(schema.user).where(eq(schema.user.id, session.userId));
          // Same answer as a wrong password, so a removal is not revealed.
          if (!member || member.deactivatedAt) throw wrongPassword();
        },
        // Signing in with a password is the only way a session is made. Same answer as a wrong password, no cookie yet.
        after: async (session, ctx) => {
          if (!(await confirmSignIn(session, ctx?.body?.password, requestLocale(ctx?.headers)))) throw wrongPassword();
        },
      },
    },
  },
  // A second lock behind the list of open routes (`routes.ts`). Password, profile and session changes go through the app's
  // own actions, which apply the breach check, end sessions and write account events.
  disabledPaths: [
    "/sign-up/email",
    "/change-password",
    "/verify-password",
    "/update-user",
    "/update-session",
    "/change-email",
    "/delete-user",
    "/delete-user/callback",
    "/list-sessions",
    "/revoke-session",
    "/revoke-sessions",
    "/revoke-other-sessions",
    "/request-password-reset",
    "/reset-password",
    "/verify-email",
    "/send-verification-email",
    "/list-accounts",
    "/account-info",
    "/link-social",
    "/unlink-account",
    "/sign-in/social",
    "/get-access-token",
    "/refresh-token",
    "/error",
    "/ok",
  ],
  // Unexpected errors go to `authRoute`, which logs no values.
  onAPIError: { throw: true },
  // Only the first line: a failed query's message goes on with its parameters.
  logger: { level: "error", log: (level, message) => console[level === "error" ? "error" : "warn"](`auth: ${String(message).split("\n")[0].slice(0, 200)}`) },
  telemetry: { enabled: false },
  advanced: {
    // A non-empty list switches X-Forwarded-For parsing to right-to-left: the rightmost entry is the address the
    // reverse proxy saw, so values a client prepends cannot pick or merge rate-limit buckets.
    ipAddress: { trustedProxies: ["127.0.0.1/32"] },
  },
  plugins: [signInGuard, nextCookies()],
});
