"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { Panel } from "@/components/panel";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusContent, settle } from "@/lib/settle";
import { collectAction, keepAction, newVersionAction } from "../actions/questions";

/** One press, and the page shows what came of it. */
function Press({ label, name, small = false, primary = false, act }: { label: string; /** Said to a screen reader where many buttons read alike. */ name?: string; small?: boolean; primary?: boolean; act: () => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size={small ? "sm" : undefined}
      variant={primary ? undefined : "secondary"}
      aria-label={name}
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
    <Panel variant="plain" title={t("againTitle")} description={`${effect} ${t("cost")}`} action={<Press label={t("collectAgain")} act={() => collectAction(siteId)} />}>
      {null}
    </Panel>
  );
}

/** A person's word: the question is one of the firm's customers. */
export function Keep({ siteId, topicId, label, name }: { siteId: string; topicId: string; label: string; name: string }) {
  return <Press small label={label} name={name} act={() => keepAction(siteId, topicId)} />;
}

export function NewVersion({ siteId }: { siteId: string }) {
  return <Press label={useTranslations("questions")("newVersion")} act={() => newVersionAction(siteId)} />;
}
