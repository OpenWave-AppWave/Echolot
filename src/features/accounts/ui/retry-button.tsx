"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { retryJobAction } from "../actions/instance";

export function RetryButton({ job }: { job: { queue: string; id: string; failedAt: string } }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="secondary"
      size="sm"
      pending={pending}
      aria-label={t("instance.failed.retryFor", { job: job.queue })}
      onClick={() =>
        startTransition(async () => {
          const result = await retryJobAction(job);
          toast(result.ok ? { title: t("instance.failed.retried") } : { variant: "error", title: t(`errors.${result.error}`) });
        })
      }
    >
      {t("instance.failed.retry")}
    </Button>
  );
}
