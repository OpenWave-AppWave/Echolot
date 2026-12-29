import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

export const link = "inline-flex min-h-6 items-center underline underline-offset-4 [overflow-wrap:anywhere]";

export async function wordsOf(zone: string) {
  const [t, format] = await Promise.all([getTranslations(), getFormatter()]);
  return {
    t, format,
    day: (at: Date | string) => format.dateTime(new Date(at), { dateStyle: "medium", timeZone: zone }),
    /** An address that a stranger's website named: only a web page can be opened. */
    outward: (href: string | null, text: ReactNode) => {
      const url = href ? URL.parse(href) : null;
      return url && /^https?:$/.test(url.protocol) ? <a href={url.href} target="_blank" rel="noopener noreferrer nofollow" className={link}>{text}<span className="sr-only"> ({t("register.newTab")})</span></a> : <>{text}</>;
    },
  };
}
export type Words = Awaited<ReturnType<typeof wordsOf>>;
