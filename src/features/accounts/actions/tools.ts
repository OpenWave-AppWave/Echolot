"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { removeLogin } from "@/platform/providers/dataforseo";
import { removeKey } from "@/platform/providers/openrouter";
import { resumeDataforseo, resumeOpenrouter, saveDataforseo, saveOpenrouter, skipTools } from "../tools";
import { ownPassword } from "./input";

// Both pages that show the tools, and every site that waits for one.
const refresh = () => revalidatePath("/", "layout");
const oneLine = z.string().trim().min(1).max(254).regex(/^[^\p{Cc}]+$/u);
// The login goes before a colon in the header.
const loginInput = z.object({ login: oneLine.regex(/^[^:]+$/), password: oneLine });
const keyInput = z.string().trim().max(254).regex(/^[\x21-\x7e]+$/);
const modelInput = z.object({ reading: z.string().min(1).max(200), writing: z.string().min(1).max(200).nullable() });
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

/** `key` empty: only the models change. */
export async function saveOpenrouterAction(input: { key: string; reading: string; writing: string | null }, password: string) {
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

const removes = { dataforseo: removeLogin, openrouter: removeKey };
const resumes = { dataforseo: resumeDataforseo, openrouter: resumeOpenrouter };
export type Tool = keyof typeof removes;
const toolInput = z.enum(["dataforseo", "openrouter"]);

export async function removeToolAction(tool: Tool, password: string): Promise<Result> {
  const session = await requireAdmin();
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: ownPassword.parse(password) }, removes[toolInput.parse(tool)]));
  refresh();
  return result;
}

/** `seen`: the reason the person was shown; another one that came meanwhile is not cleared. */
export async function resumeToolAction(tool: Tool, seen: string) {
  const session = await requireAdmin();
  if (!mayCheck(session.user.id)) return { ok: false, error: "rate_limited" } as const;
  const code = z.string().max(40).safeParse(seen);
  if (!code.success) return { ok: false, error: "pause_changed" } as const;
  const result = await withoutQueryValues(resumes[toolInput.parse(tool)](signedIn(session), code.data));
  refresh();
  return result;
}

export async function skipToolsAction() {
  const session = await requireAdmin();
  await withoutQueryValues(adminChange(signedIn(session), { password: null }, skipTools));
  redirect("/");
}
