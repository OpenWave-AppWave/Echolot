import { useFormatter, useTranslations } from "next-intl";
import { TimelineList } from "@/components/timeline-list";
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
        children: (
          <dl className="grid gap-1 text-sm [overflow-wrap:anywhere]">
            {([["before", before], ["after", after]] as const).map(([name, value]) => (
              <div key={name} className="flex gap-2">
                <dt className="w-12 shrink-0 text-muted-foreground">{t(name)}</dt>
                <dd lang={value ? (language ?? undefined) : undefined}>{(field === "price" ? value?.toUpperCase() : value) ?? t("nothing")}</dd>
              </div>
            ))}
          </dl>
        ),
      }))}
    />
  );
}
