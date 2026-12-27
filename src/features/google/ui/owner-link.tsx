import { and, eq } from "drizzle-orm";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Panel } from "@/components/panel";
import { lastLink } from "@/platform/auth/connect-link";
import { db, withoutQueryValues } from "@/platform/db/client";
import { siteSource } from "@/platform/db/schema";
import { googleConnection } from "@/platform/providers/google";
import { stateOf } from "../access";
import { OwnerLinkButtons } from "./owner-link-buttons";

/** The link a member sends to whoever has the Google and Bing accounts of the website. Nothing when there is nothing left to connect with it. */
/** `pointTo`: where the panel stands closed; then only one line that leads there. */
export async function OwnerLink({ siteId, admin, pointTo, bare }: { siteId: string; admin: boolean; pointTo?: string; /** The buttons alone, for a tutorial. */ bare?: boolean }) {
  const [t, format, connection, sources, last, [bing]] = await Promise.all([getTranslations("ownerLink.panel"), getFormatter(), withoutQueryValues(googleConnection()), withoutQueryValues(stateOf(siteId)), withoutQueryValues(lastLink(siteId)), withoutQueryValues(db.select({ state: siteSource.state }).from(siteSource).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, "bing"))))]);
  const isOpen = last?.state === "open";
  /** Only an admin's link carries Bing. */
  const canConnect = (admin && bing?.state !== "connected") || ((connection.account.name !== null || connection.client.from !== null) && sources.some(({ state }) => state !== "connected"));
  if (!isOpen && !canConnect) return null;
  if (bare) return <OwnerLinkButtons siteId={siteId} isOpen={isOpen} canConnect={canConnect} />;
  if (pointTo) return <Link href={pointTo} className="w-fit text-sm underline underline-offset-4">{t("point")}</Link>;
  const day = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Panel data-testid="owner-link">
      <div className="grid gap-4">
        <p className="max-w-[56ch] text-xs text-muted-foreground">{t("about")}</p>
        {last && last.state !== "revoked" && <p className="text-sm">{t(last.state, { when: day(last.state === "used" ? last.usedAt! : last.expiresAt), name: last.by })}</p>}
        <OwnerLinkButtons siteId={siteId} isOpen={isOpen} canConnect={canConnect} />
      </div>
    </Panel>
  );
}
