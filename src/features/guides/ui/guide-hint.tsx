import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { GuideKey } from "../types";
import { textOf } from "./words";

/** Where a connection is missing: the link to its tutorial. `withCost`: with the sentence on what is unknown without it, once per page. */
export async function GuideHint({ guide, href, withCost }: { guide: GuideKey; href: string; withCost?: boolean }) {
  const [t, text] = await Promise.all([getTranslations("guides"), textOf(guide)]);
  return (
    <p className="text-sm">
      {withCost && `${text.missing} `}
      <Link id={`read-guide-${guide}`} href={href} scroll={false} className="inline-flex min-h-6 items-center underline underline-offset-4">
        {t("how")}
        <span className="sr-only">: {text.title}</span>
      </Link>
    </p>
  );
}
