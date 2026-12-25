import { getFormatter, getTranslations } from "next-intl/server";
import { Panel } from "@/components/panel";
import { withoutQueryValues } from "@/platform/db/client";
import { googleConnection } from "@/platform/providers/google";
import { stateOf } from "../access";
import { lastLink } from "../owner-link";
import { OwnerLinkButtons } from "./owner-link-buttons";

/** The link a member sends to whoever has the Google accounts of the website. Nothing when there is nothing left to connect with it. */
export async function OwnerLink({ siteId }: { siteId: string }) {
  const [t, format, connection, sources, last] = await Promise.all([getTranslations("ownerLink.panel"), getFormatter(), withoutQueryValues(googleConnection()), withoutQueryValues(stateOf(siteId)), withoutQueryValues(lastLink(siteId))]);
  const isOpen = last?.state === "open";
  const canConnect = (connection.account.name !== null || connection.client.from !== null) && sources.some(({ state }) => state !== "connected");
  if (!isOpen && !canConnect) return null;
  const day = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Panel title={t("title")} description={t("about")} data-testid="owner-link">
      <div className="grid gap-4">
        {last && last.state !== "revoked" && <p className="text-sm">{t(last.state, { when: day(last.state === "used" ? last.usedAt! : last.expiresAt), name: last.by })}</p>}
        <OwnerLinkButtons siteId={siteId} isOpen={isOpen} canConnect={canConnect} />
      </div>
    </Panel>
  );
}
