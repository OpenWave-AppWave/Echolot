import { getFormatter, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import type { Done } from "../state";
import type { GuideKey } from "../types";

const WORD: Partial<Record<GuideKey, "switchedOn" | "found" | "read">> = { indexnow: "switchedOn", google_listing: "found", logs_wordpress: "read" };
const NOT_DONE = { broken: "lost", gone: "gone", unchecked: "unchecked" } as const;

/** How the thing a tutorial is for stands now. */
export async function DoneBadge({ guide, done: { done, why, confirmed } }: { guide: GuideKey; done: Done }) {
  const [t, format] = await Promise.all([getTranslations("guides.state"), getFormatter()]);
  if (confirmed) return <Badge variant="success">{t("confirmed", { when: format.dateTime(confirmed.at, { dateStyle: "medium" }), name: confirmed.by })}</Badge>;
  if (done) return <Badge variant="success">{t(WORD[guide] ?? "connected")}</Badge>;
  return <Badge variant={why === "broken" ? "warning" : "neutral"}>{t(why ? NOT_DONE[why] : "open")}</Badge>;
}
