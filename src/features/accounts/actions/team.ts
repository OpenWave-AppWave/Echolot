"use server";

import { getTranslations } from "next-intl/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminChange, type AdminStep, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { type Role, ROLES } from "@/platform/db/schema";
import { allow } from "@/platform/net/rate-limit";
import { sendSystemMail } from "@/platform/providers/mail/system-mail";
import { createInvite, revokeInvite } from "../invites";
import { changeRole, deactivateMember, mailName, reactivateMember } from "../members";
import { newTemporaryPassword, setTemporaryPassword } from "../passwords";
import { ownPassword, personId } from "./input";

export type InviteState = { error?: string; email?: string; role?: Role; link?: string; expiresAt?: string; mailed?: boolean; mailError?: string };

const PAGE = "/settings/team";
const role = z.enum(ROLES);

export async function createInviteAction(_state: InviteState, form: FormData): Promise<InviteState> {
  const session = await requireAdmin();
  const given = role.safeParse(form.get("role"));
  if (!given.success) return { error: "generic" };
  const email = z.email().max(254).safeParse(String(form.get("email") ?? "").trim());
  if (!email.success) return { error: "invalid_email", role: given.data };
  const password = ownPassword.parse(form.get("ownPassword"));
  const result = await withoutQueryValues(adminChange<{ token: string; expiresAt: Date }>(signedIn(session), { password, shared: true }, (step) => createInvite(step, email.data, given.data)));
  if (!result.ok) return { error: result.error, email: email.data, role: given.data };
  revalidatePath(PAGE);
  // Built from the configured public URL, never from the Host header (no poisoned links).
  const link = new URL(`/invite/${result.token}`, process.env.BETTER_AUTH_URL).toString();
  const state = { email: email.data.toLowerCase(), link, expiresAt: result.expiresAt.toISOString() };
  if (form.get("send") !== "on") return state;
  // The link is shown either way. Limited per person and for all: invites cannot become a way to mail many outsiders.
  if (!allow(`invite-mail:${session.user.id}`, 20, 60 * 60_000) || !allow("invite-mail:all", 50, 60 * 60_000)) return { ...state, mailError: "rate_limited" };
  const t = await getTranslations("team.invite.mail");
  const name = mailName(session.user.name);
  const failure = await withoutQueryValues(
    sendSystemMail({
      to: state.email,
      subject: t("subject", { name }),
      text: t("body", { name, url: link }),
      html: { preheader: t("preheader"), heading: t("heading"), paragraphs: [t("intro", { name })], button: { label: t("button"), url: link }, after: [t("fallback"), link], footer: t("footer") },
    }),
  );
  if (failure) console.error(`invite mail not sent: ${failure}`);
  return failure ? { ...state, mailError: failure } : { ...state, mailed: true };
}

export async function revokeInviteAction(id: string): Promise<Result> {
  const session = await requireAdmin();
  const invite = z.uuid().safeParse(id);
  if (!invite.success) return { ok: false, error: "not_found" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null, shared: true }, (step) => revokeInvite(step, invite.data)));
  revalidatePath(PAGE);
  return result;
}

/** What an admin does to somebody else's access, with their own password. */
async function onMember<T extends object>(targetId: string, password: string, act: (step: AdminStep, targetId: string) => Promise<Result<T>>): Promise<Result<T>> {
  const session = await requireAdmin();
  const target = personId.safeParse(targetId);
  if (!target.success) return { ok: false, error: "not_found" };
  const result = await withoutQueryValues(adminChange<T>(signedIn(session), { password: ownPassword.parse(password) }, (step) => act(step, target.data)));
  revalidatePath(PAGE);
  return result;
}

export async function changeRoleAction(targetId: string, to: Role, password: string): Promise<Result> {
  await requireAdmin();
  const wanted = role.safeParse(to);
  if (!wanted.success) return { ok: false, error: "generic" };
  return onMember(targetId, password, (step, id) => changeRole(step, id, wanted.data));
}

export async function setTemporaryPasswordAction(targetId: string, password: string): Promise<Result<{ password: string }>> {
  await requireAdmin();
  const made = await newTemporaryPassword();
  return onMember(targetId, password, (step, id) => setTemporaryPassword(step, id, made));
}

export async function deactivateMemberAction(targetId: string, password: string): Promise<Result> {
  await requireAdmin();
  return onMember(targetId, password, deactivateMember);
}

/** `seen`: the role the dialog showed, which the person gets back. */
export async function reactivateMemberAction(targetId: string, seen: Role, password: string): Promise<Result> {
  await requireAdmin();
  const shown = role.safeParse(seen);
  if (!shown.success) return { ok: false, error: "generic" };
  return onMember(targetId, password, (step, id) => reactivateMember(step, id, shown.data));
}
