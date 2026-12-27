import { getFormatter, getTranslations } from "next-intl/server";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { Panel } from "@/components/panel";
import { TimelineEntry, TimelineList } from "@/components/timeline-list";
import type { RoundDeps } from "@/lib/comparison";
import { requireMember } from "@/platform/auth/session";
import { db, withoutQueryValues } from "@/platform/db/client";
import { site } from "@/platform/db/schema";
import { sinceOf } from "../visits";
import { VisitMark } from "./visit-mark";

const MARK = { needs_you: "warning", outage: "danger", failed: "danger", measurement: "success", change: "neutral" } as const;

/** What is new on a site since this member opened it last. Nothing on the first visit: there is no time to count from. */
export async function SinceVisit({ siteId, deps }: { siteId: string; deps: Pick<RoundDeps, "compare"> }) {
  const { user } = await requireMember();
  const [t, format, { since, lines }, [about]] = await Promise.all([getTranslations("changes.visit"), getFormatter(), withoutQueryValues(sinceOf(siteId, user.id, deps)), withoutQueryValues(db.select({ timeZone: site.timeZone }).from(site).where(eq(site.id, siteId)))]);
  const when = (at: Date) => format.dateTime(at, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: about?.timeZone });
  return (
    <>
      <VisitMark siteId={siteId} />
      {since && (
        <Panel variant="plain" title={t("title")} description={when(since)} data-testid="since-visit">
          {lines.length ? (
            <TimelineList label={t("title")}>
              {lines.map(({ kind, count, from, at, href }) => (
                <TimelineEntry key={`${kind}-${href}-${at.toISOString()}`} at={at.toISOString()} time={when(at)} marker={MARK[kind]} title={<Link href={href} className="underline underline-offset-4">{t(kind, { count, from: from ? when(from) : "", to: when(at) })}</Link>} />
              ))}
            </TimelineList>
          ) : (
            <p className="text-sm text-text-secondary">{t("nothing")}</p>
          )}
        </Panel>
      )}
    </>
  );
}
