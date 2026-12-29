import { useTranslations } from "next-intl";
import { SectionTabs } from "@/components/section-tabs";

export const PARTS = ["map", "set", "bank"] as const;
export type Part = (typeof PARTS)[number];

/** What the page of questions is made of. The articles have an address of their own. */
export function QuestionTabs({ siteId, current, counts = {} }: { siteId: string; current: Part | "articles"; counts?: { [Of in Part]?: number } }) {
  const t = useTranslations("map");
  const hrefs = { map: `/sites/${siteId}/questions?part=map`, set: `/sites/${siteId}/questions?part=set`, bank: `/sites/${siteId}/questions?part=bank`, articles: `/sites/${siteId}/questions/articles` };
  return <SectionTabs label={t("tabs")} current={hrefs[current]} tabs={([...PARTS, "articles"] as const).map((one) => ({ href: hrefs[one], label: t(`tab.${one}`), count: one === "articles" ? undefined : counts[one] }))} />;
}
