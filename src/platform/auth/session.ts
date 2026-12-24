import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { SignedIn } from "./access";
import { auth } from "./auth";
import { deviceCookie, newDevice } from "./known-device";
import { safeNext } from "./redirects";

/** One session lookup per request, shared by layouts, pages, actions and the i18n config. */
export const getSession = cache(async () => {
  const now = new Headers(await headers());
  // When an action gave the browser a new session, the page drawn after it has the new cookies only here.
  now.set("cookie", (await cookies()).toString());
  return auth.api.getSession({ headers: now });
});

/** For the page and action that replace a temporary password, and nothing else. */
export async function requireMemberChoosingPassword() {
  const session = await getSession();
  if (!session || session.user.deactivatedAt) {
    const next = safeNext((await headers()).get("x-pathname"));
    redirect(next === "/" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(next)}`);
  }
  return session;
}

/** Starts every route handler: null instead of a redirect, which a script would follow. */
export async function memberOrNull() {
  const session = await getSession();
  return session && !session.user.deactivatedAt && !session.user.mustChangePassword ? session : null;
}

/** Starts every page and action (the proxy only looks for a cookie). */
export async function requireMember() {
  const session = await requireMemberChoosingPassword();
  if (session.user.mustChangePassword) redirect("/new-password");
  return session;
}

/** Starts every page and action for admins; a change asks again in its transaction (`adminChange`). */
export async function requireAdmin() {
  const session = await requireMember();
  if (session.user.role !== "admin") redirect("/settings");
  return session;
}

export const signedIn = ({ user, session }: { user: { id: string }; session: { id: string } }): SignedIn => ({ id: user.id, sessionId: session.id });

/**
 * A new session for this browser after its member changed the password: every old one, and any copy of its cookie, ended.
 * The sign-in page when that is refused (too many wrong passwords for the address); the change itself is saved by then.
 */
export async function signInAgain(email: string, password: string) {
  // Known from the start: the old cookie ended with the old password, and strangers may have used up the address's tries.
  const [given, device] = [new Headers(await headers()), await newDevice(email)];
  if (device) given.set("cookie", `${deviceCookie().name}=${device}`);
  const done = await auth.api.signInEmail({ body: { email, password }, headers: given }).then(
    () => true,
    () => false,
  );
  if (!done) redirect("/sign-in");
}
