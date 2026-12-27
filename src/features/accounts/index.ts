import type { Locale } from "@/lib/locale";
import { getSession } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { updateProfile } from "./members";

export { findOpenInvite } from "./invites";
export { findOpenReset } from "./passwords";
export { toolsWait } from "./tools";
export { AccountSettings } from "./ui/account-settings";
export { ForgotForm } from "./ui/forgot-form";
export { InstanceSettings } from "./ui/instance-settings";
export { AcceptInviteForm, ResetForm } from "./ui/link-forms";
export { NewPasswordForm } from "./ui/new-password-form";
export { SignInForm } from "./ui/sign-in-form";
export { type ConnectableTool, ConnectTools, ToolConnect, ToolsSettings } from "./ui/tools";
export { TeamSettings } from "./ui/team-settings";

/** Keeps the language with the account of whoever is signed in; nothing for a visitor. */
export async function setOwnLocale(locale: Locale) {
  const session = await getSession();
  if (session && !session.user.deactivatedAt) await withoutQueryValues(updateProfile(session.user.id, { locale }));
}
