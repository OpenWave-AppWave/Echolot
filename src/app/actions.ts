"use server";

import { cookies } from "next/headers";
import { isLocale, LOCALE_COOKIE } from "@/lib/locale";

/** Public: it sets the visitor's own language cookie and nothing else. */
export async function setLocaleAction(locale: string) {
  if (!isLocale(locale)) return { ok: false, error: "invalid_locale" } as const;
  (await cookies()).set(LOCALE_COOKIE, locale, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  return { ok: true } as const;
}
