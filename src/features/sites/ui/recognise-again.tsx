"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { settle } from "@/lib/settle";
import { recogniseAction } from "../actions/sites";
import { STATUS_ID } from "./state";

export function RecogniseAgain({ siteId, first = false }: { siteId: string; first?: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="secondary"
      pending={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(recogniseAction)(siteId);
          // The button is gone while the website is read; the sentence of the site says how it goes.
          if (result.ok) document.getElementById(STATUS_ID)?.focus();
          else toast({ variant: "error", title: t(`errors.${result.error}`) });
        })
      }
    >
      {t(first ? "addSite.recognise" : "addSite.recogniseAgain")}
    </Button>
  );
}
