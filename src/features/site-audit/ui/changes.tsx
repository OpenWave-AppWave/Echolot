import { useFormatter, useTranslations } from "next-intl";
import { TimelineList } from "@/components/timeline-list";
import { BeforeAfter } from "@/platform/shell/before-after";
import type { stageNow } from "../stage";

/** What changed on the pages, the newest first. Both versions are a stranger's text. */
export function Changes({ changes, timeZone, language }: { changes: NonNullable<Awaited<ReturnType<typeof stageNow>>>["changes"]; timeZone: string; language: string | null }) {
  const [t, format] = [useTranslations("audit"), useFormatter()];
  return (
    <TimelineList
      label={t("changesTitle")}
      items={changes.map(({ id: key, at, field, before, after, address: page }) => ({
        id: key,
        at: at.toISOString(),
        time: format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone }),
        marker: "neutral",
        title: <span className="[overflow-wrap:anywhere]">{t(`changed.${field!}`, { page })}</span>,
        children: <BeforeAfter change={{ field, before, after }} language={language} />,
      }))}
    />
  );
}
