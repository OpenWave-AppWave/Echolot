import { inArray } from "drizzle-orm";
import { adminChange, type AdminStep, type Result, type SignedIn } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { appSetting } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { checkLogin, currentLogin, keepBalance, type LoginCheck, resume, saveLogin } from "@/platform/providers/dataforseo";

/** Whether an admin is still to be shown the tools: none was ever connected here and nobody skipped the screen. */
export async function toolsWait() {
  if (await currentLogin()) return false;
  const rows = await db.select({ name: appSetting.name }).from(appSetting).where(inArray(appSetting.name, ["dataforseo", "tools_skipped"]));
  return rows.length === 0;
}

export async function skipTools(step: AdminStep): Promise<Result> {
  await step.tx.insert(appSetting).values({ name: "tools_skipped", value: "{}", updatedById: step.id }).onConflictDoNothing();
  return { ok: true };
}

/** `detail`: the reason, as the provider gave it. */
type ToolRefused = { ok: false; error: "tool_refused"; detail: string };

/** Asks the provider before anything is stored; only credentials that work are. */
export async function saveDataforseo(input: { login: string; password: string }, by: SignedIn, ownPassword: string): Promise<Result | ToolRefused> {
  const checked = await checkLogin(input, 15_000);
  if (!checked.ok) return { ok: false, error: "tool_refused", detail: checked.code };
  // Asked after the provider's answer: credentials mistyped a few times must not use up the tries of the own password.
  return adminChange(by, { password: ownPassword }, async (step) => {
    await saveLogin(step, input, checked.balance);
    return { ok: true };
  });
}

/** What the provider says now, for a page that is already shown; null when it was asked often enough. */
export async function askTool(): Promise<LoginCheck | null> {
  const login = await currentLogin();
  // The call is free. The limit is for a page that reloads without end, not for a team that looks at it.
  if (!login || !allow("key-check:page", 60, 60_000)) return null;
  const checked = await checkLogin(login, 5_000);
  if (checked.ok) await keepBalance(checked.balance);
  return checked;
}

/** Lets work go on once the free check passes; otherwise the reason stays, and the work with it. */
export async function resumeDataforseo(by: SignedIn, seen: string): Promise<Result | ToolRefused> {
  const login = await currentLogin();
  const checked = login ? await checkLogin(login, 15_000) : ({ ok: false, code: "not_connected" } as const);
  if (!checked.ok) return { ok: false, error: "tool_refused", detail: checked.code };
  await keepBalance(checked.balance);
  if (checked.balance.amount <= 0) return { ok: false, error: "tool_refused", detail: "no_balance" };
  return adminChange(by, { password: null }, (step) => resume(step, seen));
}
