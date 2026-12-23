"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { Result } from "@/platform/auth/access";
import { validateNewPassword } from "@/platform/auth/passwords";
import { requireMember, requireMemberChoosingPassword, signedIn, signInAgain } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { endSession, memberName, updateProfile } from "../members";
import { changeOwnPassword, replaceTemporaryPassword } from "../passwords";
import { type FormState, ownPassword, personId } from "./input";

export async function updateNameAction(_state: FormState, form: FormData): Promise<FormState> {
  const { user } = await requireMember();
  const name = memberName.safeParse(form.get("name"));
  if (!name.success) return { error: "invalid_name" };
  await withoutQueryValues(updateProfile(user.id, { name: name.data }));
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function setMotionAction(reduced: boolean): Promise<Result> {
  const { user } = await requireMember();
  const wanted = z.boolean().safeParse(reduced);
  if (!wanted.success) return { ok: false, error: "generic" };
  await withoutQueryValues(updateProfile(user.id, { reduceMotion: wanted.data }));
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function changePasswordAction(_state: FormState, form: FormData): Promise<FormState> {
  const session = await requireMember();
  const next = String(form.get("newPassword") ?? "");
  if (next !== String(form.get("repeatPassword") ?? "")) return { error: "password_mismatch" };
  const passwordError = await validateNewPassword(next);
  if (passwordError) return { error: passwordError };
  const result = await withoutQueryValues(changeOwnPassword(signedIn(session), ownPassword.parse(form.get("currentPassword")), next));
  if (!result.ok) return { error: result.error };
  await signInAgain(session.user.email, next);
  revalidatePath("/settings");
  return { ok: true };
}

export async function endSessionAction(id: string): Promise<Result> {
  const session = await requireMember();
  const target = personId.safeParse(id);
  if (!target.success) return { ok: false, error: "not_found" };
  const result = await withoutQueryValues(endSession(signedIn(session), target.data));
  revalidatePath("/settings");
  return result;
}

export async function replaceTemporaryPasswordAction(_state: FormState, form: FormData): Promise<FormState> {
  const session = await requireMemberChoosingPassword();
  if (!session.user.mustChangePassword) redirect("/");
  const password = String(form.get("password") ?? "");
  if (password !== String(form.get("repeat") ?? "")) return { error: "password_mismatch" };
  const passwordError = await validateNewPassword(password);
  if (passwordError) return { error: passwordError };
  const result = await withoutQueryValues(replaceTemporaryPassword(signedIn(session), password));
  if (!result.ok) return { error: result.error };
  await signInAgain(session.user.email, password);
  return { ok: true };
}
