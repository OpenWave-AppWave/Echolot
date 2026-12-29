import type { getFormatter, getTranslations } from "next-intl/server";
import type { RivalChange } from "@/platform/db/rivals";

/** Of all of them together: their median against our own growth. A line of one firm only says that its number is another one. */
export const isFaster = ({ kind, consequence }: Pick<RivalChange, "kind" | "consequence">) => kind === "reviews" && consequence === "listing";
/** Who changed what. A place that links to some of them does not say to which. */
export function rivalWords(one: RivalChange, { t, format }: { t: Awaited<ReturnType<typeof getTranslations>>; format: Awaited<ReturnType<typeof getFormatter>> }) {
  const { firms, kind, after } = one;
  const isMedian = isFaster(one);
  const who = firms.length && !(isMedian && firms.length > 1) ? format.list(firms) : t("rounds.rivals.some", { count: isMedian ? firms.length : Number(after) });
  return { who, what: isMedian ? t("rounds.rivals.faster") : t(`rounds.rivals.kinds.${kind}`) };
}
