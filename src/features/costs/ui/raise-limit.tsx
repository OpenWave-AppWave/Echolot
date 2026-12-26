"use client";

import { useFormatter, useTranslations } from "next-intl";
import { money } from "@/lib/metrics";
import { settle } from "@/lib/settle";
import { LimitForm } from "@/platform/shell/limit-form";
import { raiseLimitAction } from "../actions/raise";

/** `heading`: what has the focus once the form did its work and is gone. */
export function RaiseLimit({ siteId, runId, proposed, heading }: { siteId: string; runId: string; proposed: string; heading: string }) {
  const t = useTranslations("costs");
  const format = useFormatter();
  return (
    <LimitForm
      id={`limit-${runId}`}
      label={t("newLimit")}
      amount={proposed}
      submit={(limit) => (limit > 0 ? t("raiseTo", { limit: money(format, limit) }) : t("raise"))}
      save={(limit) => settle(raiseLimitAction)(siteId, runId, limit)}
      saved={t("raised")}
      onSaved={() => document.getElementById(heading)?.focus()}
    />
  );
}
