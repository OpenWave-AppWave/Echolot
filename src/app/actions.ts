"use server";

import { cookies } from "next/headers";
import { setOwnLocale } from "@/features/accounts";
import { isLocale, LOCALE_COOKIE } from "@/lib/locale";

/** Public: sets the visitor's own language cookie, and for a signed-in person the language of their account. */
export async function setLocaleAction(locale: string) {
  if (!isLocale(locale)) return { ok: false, error: "invalid_locale" } as const;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  await setOwnLocale(locale);
  return { ok: true } as const;
}
