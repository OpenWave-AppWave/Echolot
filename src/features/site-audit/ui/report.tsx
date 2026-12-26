import { getFormatter, getTranslations } from "next-intl/server";
import { Panel } from "@/components/panel";
import { withoutQueryValues } from "@/platform/db/client";
import { contentNow } from "../content/stage";
import type { Joined } from "../content/steps";
import { Comparison, isCompared } from "./content-tables";

/** What cited competitors have, as one measurement saw it. Its links open the sheets of the overview. */
export async function ReportComparison({ siteId, runId, joined }: { siteId: string; runId: string; joined: Joined }) {
  const [t, format, now] = await Promise.all([getTranslations(), getFormatter(), withoutQueryValues(contentNow(siteId, joined, runId))]);
  if (!(await isCompared(siteId, now))) return null;
  if (!now) return <Panel variant="plain" title={t("audit.compare.title")}><p className="text-sm">{t("audit.compare.noPages")}</p></Panel>;
  const sheet = (name: "card" | "page") => (address: string) => `/sites/${siteId}?${new URLSearchParams({ [name]: address })}`;
  return <Comparison now={now} headingLevel={2} nameOf={({ kind, address }) => (kind === "home" ? t("audit.home") : address)} link={sheet("card")} page={sheet("page")} t={t} format={format} />;
}
