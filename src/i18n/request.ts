import { cookies, headers } from "next/headers";
import { getRequestConfig } from "next-intl/server";
import { LOCALE_COOKIE, pickLocale } from "@/lib/locale";
import { tiedAll } from "@/lib/text";
import { getSession } from "@/platform/auth/session";

/** Tying goes through every message, so it is done once for each file of them. */
const tiedOnce = new WeakMap<object, object>();
const tiedOf = <Messages extends object>(messages: Messages) => {
  if (!tiedOnce.has(messages)) tiedOnce.set(messages, tiedAll(messages));
  return tiedOnce.get(messages) as Messages;
};

export default getRequestConfig(async () => {
  const [session, cookieStore, headerList] = await Promise.all([getSession(), cookies(), headers()]);
  const locale = pickLocale(session?.user.locale, cookieStore.get(LOCALE_COOKIE)?.value, headerList.get("accept-language"));
  const messages = (await import(`../../messages/${locale}.json`)).default;
  return {
    locale,
    timeZone: "Europe/Warsaw",
    messages: locale === "pl" ? tiedOf(messages) : messages,
  };
});
