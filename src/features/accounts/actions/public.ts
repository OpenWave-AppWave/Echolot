"use server";

import { getLocale, getTranslations } from "next-intl/server";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { isLocale } from "@/lib/locale";
import type { Result } from "@/platform/auth/access";
import { deviceCookie, newDevice } from "@/platform/auth/known-device";
import { validateNewPassword } from "@/platform/auth/passwords";
import { getSession } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { allow, clientIp, used } from "@/platform/net/rate-limit";
import { sendSystemMail, smtpConfigured } from "@/platform/providers/mail/system-mail";
import { acceptInvite, findOpenInvite } from "../invites";
import { memberName } from "../members";
import { findOpenReset, requestPasswordReset, resetPassword } from "../passwords";

// For people who are not signed in: everything here is limited per visitor.

const WINDOW = 15 * 60_000;
const token = z.string().min(1).max(100);
const inviteInput = z.object({ token, name: memberName, password: z.string().max(1024) });
const resetInput = z.object({ token, password: z.string().max(1024), repeat: z.string().max(1024) });

/** Public: whoever holds an open invite has no account yet. */
export async function acceptInviteAction(token: string, name: string, password: string): Promise<Result<{ email: string }>> {
  if (await getSession()) return { ok: false, error: "signed_in" };
  if (!allow(`invite-use:${clientIp(await headers())}`, 10, WINDOW)) return { ok: false, error: "rate_limited" };
  const parsed = inviteInput.safeParse({ token, name, password });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return { ok: false, error: field === "name" ? "invalid_name" : field === "password" ? "password_too_long" : "invite_invalid" };
  }
  // An invalid link must not trigger the breach-check request.
  if (!(await withoutQueryValues(findOpenInvite(parsed.data.token)))) return { ok: false, error: "invite_invalid" };
  const passwordError = await validateNewPassword(parsed.data.password);
  if (passwordError) return { ok: false, error: passwordError };
  const locale = await getLocale();
  return withoutQueryValues(acceptInvite(parsed.data.token, parsed.data.name, parsed.data.password, isLocale(locale) ? locale : null));
}

const MAILS_PER_HOUR = 100;
const address = z.string().trim().max(254, { abort: true }).toLowerCase().pipe(z.email());

/**
 * Public: for people who cannot sign in. Always answers the same, at the same speed: the lookup and the mail happen after the response, so neither the
 * answer nor its timing tells whether the address belongs to a member.
 */
export async function requestResetAction(email: string): Promise<Result> {
  const parsed = address.safeParse(email);
  if (!parsed.success) return { ok: false, error: "invalid_email" };
  const ip = clientIp(await headers());
  if (!allow(`reset-ip:${ip}`, 5, WINDOW)) return { ok: false, error: "reset_rate_limited" };
  const t = await getTranslations("passwordReset.mail");
  after(async () => {
    try {
      // Silently capped per address, so nobody can flood a member's inbox.
      if (!allow(`reset-email:${parsed.data}`, 3, 60 * 60_000) || !(await smtpConfigured())) return;
      // Asked before the link is made: making one ends the link the member already has.
      if (used("reset-all:instance") >= MAILS_PER_HOUR) return void console.error("password reset mail not sent: hourly limit of the instance");
      const link = await withoutQueryValues(requestPasswordReset(parsed.data, ip));
      // The overall cap counts only mails to members, so made-up addresses cannot switch reset off for everybody.
      if (!link || !allow("reset-all:instance", MAILS_PER_HOUR, 60 * 60_000)) return;
      const url = new URL(`/reset-password/${link.token}`, process.env.BETTER_AUTH_URL).toString();
      const failure = await sendSystemMail({
        to: link.email,
        subject: t("subject"),
        text: t("body", { url }),
        html: { preheader: t("preheader"), heading: t("heading"), paragraphs: [t("intro")], button: { label: t("button"), url }, after: [t("fallback"), url], footer: t("ignore") },
      });
      if (failure) console.error(`password reset mail not sent: ${failure}`);
    } catch {
      console.error("password reset mail not sent: internal error");
    }
  });
  return { ok: true };
}

/** Public: the link from the mail is what lets somebody in here. */
export async function resetPasswordAction(token: string, password: string, repeat: string): Promise<Result<{ email: string }>> {
  const ip = clientIp(await headers());
  if (!allow(`reset-use:${ip}`, 10, WINDOW)) return { ok: false, error: "reset_rate_limited" };
  const parsed = resetInput.safeParse({ token, password, repeat });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.path[0] === "token" ? "reset_invalid" : "password_too_long" };
  if (parsed.data.password !== parsed.data.repeat) return { ok: false, error: "password_mismatch" };
  // An invalid link must not trigger the breach-check request.
  if (!(await withoutQueryValues(findOpenReset(parsed.data.token)))) return { ok: false, error: "reset_invalid" };
  const passwordError = await validateNewPassword(parsed.data.password);
  if (passwordError) return { ok: false, error: passwordError };
  const result = await withoutQueryValues(resetPassword(parsed.data.token, parsed.data.password, ip));
  // Whoever has the mailbox gets in, also while strangers keep the address at its limit for browsers not known.
  const device = result.ok ? await withoutQueryValues(newDevice(result.email)) : null;
  const { name, options } = deviceCookie();
  if (device) (await cookies()).set(name, device, options);
  return result;
}
