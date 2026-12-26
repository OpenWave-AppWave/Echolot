import { getFormatter, getTranslations } from "next-intl/server";
import { Panel } from "@/components/panel";
import { money } from "@/lib/metrics";
import { withoutQueryValues } from "@/platform/db/client";
import { readingLimit } from "@/platform/runs/reading-limit";
import { ReadingLimitForm } from "./reading-limit-form";

/** The most that the language model may cost in one run. Everybody sees it; only an admin changes it. */
export async function ReadingLimit({ admin }: { admin: boolean }) {
  const [t, format, limit] = await Promise.all([getTranslations("tools.readingLimit"), getFormatter(), withoutQueryValues(readingLimit())]);
  return (
    <Panel aria-label={t("title")} title={t("title")} description={t("help")}>
      {admin ? <ReadingLimitForm limit={format.number(limit, { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 4 })} /> : <p className="text-sm">{money(format, limit)}</p>}
    </Panel>
  );
}
