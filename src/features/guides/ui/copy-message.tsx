"use client";

import { useTranslations } from "next-intl";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";

/** A message to send on: one press copies it, and it can be read and selected first. */
export function CopyMessage({ id, text }: { id: string; text: string }) {
  const [t, all, toast] = [useTranslations("guides"), useTranslations("common"), useToast()];
  return (
    <div className="grid justify-items-start gap-2">
      <div className="w-full">
        <Textarea id={id} label={t("message.label")} readOnly rows={5} value={text} />
      </div>
      <Button type="button" variant="secondary" onClick={() => navigator.clipboard.writeText(text).then(() => toast({ title: all("copied") }), () => toast({ variant: "error", title: all("copyFailed") }))}>
        {t("message.copy")}
      </Button>
    </div>
  );
}
