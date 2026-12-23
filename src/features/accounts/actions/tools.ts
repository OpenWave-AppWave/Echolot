"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow } from "@/platform/net/rate-limit";
import { removeLogin } from "@/platform/providers/dataforseo";
import { resumeDataforseo, saveDataforseo, skipTools } from "../tools";
import { ownPassword } from "./input";

// Both pages that show the tools, and every site that waits for one.
const refresh = () => revalidatePath("/", "layout");
const oneLine = z.string().trim().min(1).max(254).regex(/^[^\p{Cc}]+$/u);
// The login goes before a colon in the header.
const loginInput = z.object({ login: oneLine.regex(/^[^:]+$/), password: oneLine });

export async function saveDataforseoAction(input: { login: string; password: string }, password: string) {
  const session = await requireAdmin();
  if (!allow(`key-check:${session.user.id}`, 10, 15 * 60_000)) return { ok: false, error: "rate_limited" } as const;
  const parsed = loginInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "tool_refused", detail: "credentials_refused" } as const;
  const result = await withoutQueryValues(saveDataforseo(parsed.data, signedIn(session), ownPassword.parse(password)));
  if (result.ok) refresh();
  return result;
}

export async function removeDataforseoAction(password: string): Promise<Result> {
  const session = await requireAdmin();
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: ownPassword.parse(password) }, removeLogin));
  refresh();
  return result;
}

/** `seen`: the reason the person was shown; another one that came meanwhile is not cleared. */
export async function resumeDataforseoAction(seen: string) {
  const session = await requireAdmin();
  if (!allow(`key-check:${session.user.id}`, 10, 15 * 60_000)) return { ok: false, error: "rate_limited" } as const;
  const code = z.string().max(40).safeParse(seen);
  if (!code.success) return { ok: false, error: "pause_changed" } as const;
  const result = await withoutQueryValues(resumeDataforseo(signedIn(session), code.data));
  refresh();
  return result;
}

export async function skipToolsAction() {
  const session = await requireAdmin();
  await withoutQueryValues(adminChange(signedIn(session), { password: null }, skipTools));
  redirect("/");
}
