import { reasonText } from "@/platform/providers/reasons";
import type { Gap } from "../not-checked";
import type { T } from "./guide-text";

/** One assistant without a full result, in words. */
export function gapText(one: Gap, t: T) {
  const platform = t(`answers.platform.${one.platform}`);
  if (one.kind === "not_reached") return t("report.gap.not_reached", { platform });
  return one.kind === "not_asked" ? t("report.gap.not_asked", { platform, reason: reasonText(t, one.reason) }) : t(`report.gap.${one.kind}`, { platform, count: one.count, of: one.of });
}
