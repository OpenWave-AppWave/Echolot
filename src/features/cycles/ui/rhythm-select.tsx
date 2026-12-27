"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useOptimistic, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { settle } from "@/lib/settle";
import { rhythmAction } from "../actions/rhythm";

const ID = "rhythm-select";

/** Switching it on starts paid work, so its cost is shown and asked about first. Switching it off is done at once. */
export function RhythmSelect({ siteId, isOn, about }: { siteId: string; isOn: boolean; /** When the first one would be and what it costs. */ about: ReactNode }) {
  const t = useTranslations();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(isOn);
  const save = (on: boolean) =>
    startTransition(async () => {
      setShown(on);
      const result = await settle(rhythmAction)(siteId, on);
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      toast({ title: t(on ? "costs.repeat.saidOn" : "costs.repeat.saidOff") });
    });
  return (
    <div className="grid w-full max-w-[22rem] gap-1.5">
      <Label htmlFor={ID}>{t("costs.repeat.label")}</Label>
      <Select
        id={ID}
        value={shown ? "on" : "off"}
        onValueChange={(value) => {
          if ((value === "on") === shown) return;
          // Later than the press: the same Enter would otherwise press the button that has the focus in the dialog.
          if (value === "on") setTimeout(() => setAsking(true));
          else save(false);
        }}
        options={[{ value: "off", label: t("costs.repeat.off") }, { value: "on", label: t("costs.repeat.on") }]}
      />
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById(ID)?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("costs.repeat.question")}</AlertDialogTitle>
            <AlertDialogDescription>{about}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => save(true)}>{t("costs.repeat.yes")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
