"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { Panel } from "@/components/panel";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusContent, settle } from "@/lib/settle";
import { collectAction, newVersionAction } from "../actions/questions";

/** One press, and the page shows what came of it. */
function Press({ label, primary = false, act }: { label: string; primary?: boolean; act: () => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant={primary ? undefined : "secondary"}
      pending={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(act)();
          // The button goes away with its state of the page.
          if (result.ok) focusContent();
          else toast({ variant: "error", title: t(`errors.${result.error}`) });
        })
      }
    >
      {label}
    </Button>
  );
}

export function Collect({ siteId }: { siteId: string }) {
  return <Press primary label={useTranslations("questions")("collect")} act={() => collectAction(siteId)} />;
}

/** Another paid run, with what it will change. */
export function CollectAgain({ siteId, effect }: { siteId: string; effect: string }) {
  const t = useTranslations("questions");
  return (
    <Panel variant="plain" title={t("againTitle")} description={`${effect} ${t("cost")}`}>
      <Press label={t("collectAgain")} act={() => collectAction(siteId)} />
    </Panel>
  );
}

export function NewVersion({ siteId }: { siteId: string }) {
  return <Press label={useTranslations("questions")("newVersion")} act={() => newVersionAction(siteId)} />;
}
