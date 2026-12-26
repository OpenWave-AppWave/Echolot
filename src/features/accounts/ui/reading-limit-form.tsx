"use client";

import { useTranslations } from "next-intl";
import { settle } from "@/lib/settle";
import { LimitForm } from "@/platform/shell/limit-form";
import { saveReadingLimitAction } from "../actions/tools";

export function ReadingLimitForm({ limit }: { limit: string }) {
  const t = useTranslations("tools.readingLimit");
  return <LimitForm id="reading-limit" label={t("field")} amount={limit} variant="secondary" submit={() => t("save")} save={settle(saveReadingLimitAction)} saved={t("saved")} />;
}
