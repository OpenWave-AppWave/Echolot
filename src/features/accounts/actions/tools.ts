"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { removeLogin } from "@/platform/providers/dataforseo";
import { removeOauthClient, removeServiceAccount } from "@/platform/providers/google";
import { removeKey } from "@/platform/providers/openrouter";
import { READING_LIMIT, saveReadingLimit } from "@/platform/runs/reading-limit";
import { resumeDataforseo, resumeOpenrouter, saveDataforseo, saveGoogleClient, saveGoogleKey, saveOpenrouter, skipTools } from "../tools";
import { ownPassword } from "./input";

// Both pages that show the tools, and every site that waits for one.
const refresh = () => revalidatePath("/", "layout");
const oneLine = z.string().trim().min(1).max(254).regex(/^[^\p{Cc}]+$/u);
// The login goes before a colon in the header.
const loginInput = z.object({ login: oneLine.regex(/^[^:]+$/), password: oneLine });
const keyInput = z.string().trim().max(254).regex(/^[\x21-\x7e]+$/);
const modelInput = z.object({ reading: z.string().min(1).max(200).nullable(), writing: z.string().min(1).max(200).nullable() });
const mayCheck = (userId: string) => allow(`key-check:${userId}`, 10, 15 * 60_000);

export async function saveDataforseoAction(input: { login: string; password: string }, password: string) {
  const session = await requireAdmin();
  if (!mayCheck(session.user.id)) return { ok: false, error: "rate_limited" } as const;
  const parsed = loginInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "tool_refused", detail: "credentials_refused" } as const;
  const result = await withoutQueryValues(saveDataforseo(parsed.data, signedIn(session), ownPassword.parse(password)));
  if (result.ok) refresh();
  return result;
}

/** `key` empty: only the models change. `reading` null: only the key does. */
export async function saveOpenrouterAction(input: { key: string; reading: string | null; writing: string | null }, password: string) {
  const session = await requireAdmin();
  if (!mayCheck(session.user.id)) return { ok: false, error: "rate_limited" } as const;
  const models = modelInput.safeParse(input);
  if (!models.success) return { ok: false, error: "tool_refused", detail: "model_not_chosen" } as const;
  const key = keyInput.optional().safeParse(input.key || undefined);
  if (!key.success) return { ok: false, error: "tool_refused", detail: "key_refused" } as const;
  const result = await withoutQueryValues(saveOpenrouter({ key: key.data, ...models.data }, signedIn(session), ownPassword.parse(password)));
  if (result.ok) refresh();
  return result;
}

/** What reading one measurement may cost, for the runs that start from now on. */
export async function saveReadingLimitAction(limit: number): Promise<Result> {
  const session = await requireAdmin();
  const parsed = READING_LIMIT.safeParse(limit);
  if (!parsed.success) return { ok: false, error: "limit_out_of_range" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null }, (step) => saveReadingLimit(step, parsed.data)));
  if (result.ok) refresh();
  return result;
}

export async function saveGoogleKeyAction(file: string, password: string) {
  const session = await requireAdmin();
  if (!mayCheck(session.user.id)) return { ok: false, error: "rate_limited" } as const;
  const parsed = z.string().max(20_000).safeParse(file);
  if (!parsed.success) return { ok: false, error: "tool_refused", detail: "key_file_invalid" } as const;
  const result = await withoutQueryValues(saveGoogleKey(parsed.data, signedIn(session), ownPassword.parse(password)));
  if (result.ok) refresh();
  return result;
}

export async function saveGoogleClientAction(input: { id: string; secret: string }, password: string) {
  const session = await requireAdmin();
  if (!mayCheck(session.user.id)) return { ok: false, error: "rate_limited" } as const;
  const parsed = z.object({ id: keyInput.min(1), secret: keyInput.min(1) }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "tool_refused", detail: "google_client_refused" } as const;
  const result = await withoutQueryValues(saveGoogleClient(parsed.data, signedIn(session), ownPassword.parse(password)));
  if (result.ok) refresh();
  return result;
}

const removes = { dataforseo: removeLogin, openrouter: removeKey, google: removeServiceAccount, google_oauth: removeOauthClient };
const resumes = { dataforseo: resumeDataforseo, openrouter: resumeOpenrouter };
export type Tool = keyof typeof removes;
/** The tools that are paid for: they can stand still, and be let go on. */
export type MeteredTool = keyof typeof resumes;
const toolInput = z.enum(["dataforseo", "openrouter", "google", "google_oauth"]);
const metered = z.enum(["dataforseo", "openrouter"]);

export async function removeToolAction(tool: Tool, password: string): Promise<Result> {
  const session = await requireAdmin();
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: ownPassword.parse(password) }, removes[toolInput.parse(tool)]));
  refresh();
  return result;
}

/** `seen`: the reason the person was shown; another one that came meanwhile is not cleared. */
export async function resumeToolAction(tool: MeteredTool, seen: string) {
  const session = await requireAdmin();
  if (!mayCheck(session.user.id)) return { ok: false, error: "rate_limited" } as const;
  const code = z.string().max(40).safeParse(seen);
  if (!code.success) return { ok: false, error: "pause_changed" } as const;
  const result = await withoutQueryValues(resumes[metered.parse(tool)](signedIn(session), code.data));
  refresh();
  return result;
}

export async function skipToolsAction() {
  const session = await requireAdmin();
  await withoutQueryValues(adminChange(signedIn(session), { password: null }, skipTools));
  redirect("/");
}
