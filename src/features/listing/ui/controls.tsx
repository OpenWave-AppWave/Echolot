"use client";

import { useTranslations } from "next-intl";
import { useRef, useTransition } from "react";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusContent, settle } from "@/lib/settle";
import { readListingAction } from "../actions/read";

export function ReadListing({ siteId, label, primary = false }: { siteId: string; label: string; primary?: boolean }) {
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
          const result = await settle(() => readListingAction(siteId))();
          // The button goes away while the reading runs.
          if (result.ok) focusContent();
          else toast({ variant: "error", title: t(`errors.${result.error}`) });
        })
      }
    >
      {label}
    </Button>
  );
}

/** Words to correct, copy and paste elsewhere. The app sends nothing. `language`: of the words, for whoever reads them aloud. */
export function CopyText({ id, label, help, text, copy, language, rows = 5 }: { id: string; label: string; help?: string; text: string; copy: string; language?: string; rows?: number }) {
  const t = useTranslations("common");
  const toast = useToast();
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="grid justify-items-start gap-3">
      <div className="w-full">
        <Textarea ref={area} id={id} rows={rows} label={label} help={help} defaultValue={text} lang={language} />
      </div>
      <Button
        type="button"
        variant="secondary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(area.current!.value);
            toast({ title: t("copied") });
          } catch {
            area.current?.select();
            toast({ variant: "error", title: t("copyFailed") });
          }
        }}
      >
        {copy}
      </Button>
    </div>
  );
}
