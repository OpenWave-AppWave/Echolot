"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { runAgainAction } from "../actions/sites";

export function RunAgain({ siteId, runId }: { siteId: string; runId: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      size="sm"
      variant="secondary"
      pending={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(runAgainAction)(siteId, runId);
          if (!result.ok) toast({ variant: "error", title: t(`errors.${result.error}`) });
        })
      }
    >
      {t("runs.again")}
    </Button>
  );
}
