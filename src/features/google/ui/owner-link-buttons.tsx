"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusIfLost, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import { createLinkAction, revokeLinkAction } from "../actions/owner-link";

export function OwnerLinkButtons({ siteId, isOpen, canConnect }: { siteId: string; isOpen: boolean; canConnect: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  /** Only here, and only until the page is left: the server keeps a hash. */
  const [url, setUrl] = useState<string>();
  const [pending, startTransition] = useTransition();
  const [pressed, setPressed] = useState<"make" | "revoke">();
  const made = useRef<HTMLDivElement>(null);
  const shown = isOpen ? url : undefined;
  // The address is what the person made it for, and its button has just been replaced by one that asks first.
  useEffect(() => {
    if (shown) made.current?.querySelector("input")?.focus();
  }, [shown]);
  // Runs when the step has ended, also when it took these buttons with it.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const make = () => {
    setPressed("make");
    startTransition(async () => {
      const result = await settle(createLinkAction)(siteId);
      if (result.ok) setUrl(result.url);
      else toast({ title: t(`errors.${result.error}`), variant: "error" });
    });
  };
  const revoke = () => {
    setPressed("revoke");
    startTransition(async () => {
      const result = await settle(revokeLinkAction)(siteId);
      if (result.ok) setUrl(undefined);
      toast(result.ok ? { title: t("ownerLink.panel.revoked") } : { title: t(`errors.${result.error}`), variant: "error" });
    });
  };
  const makeButton = (
    <Button type="button" variant="secondary" pending={pending && pressed === "make"} disabled={pending && pressed !== "make"} onClick={isOpen ? undefined : make}>
      {t(isOpen ? "ownerLink.panel.another" : "ownerLink.panel.make")}
    </Button>
  );
  return (
    <>
      {shown && (
        <div ref={made} className="grid max-w-2xl gap-2" role="status">
          <CopyField value={shown} label={t("ownerLink.panel.title")} />
          <p className="text-sm text-text-secondary">{t("ownerLink.panel.once")}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {canConnect && (isOpen ? <Confirm trigger={makeButton} question={t("ownerLink.panel.anotherTitle")} body={t("ownerLink.panel.anotherBody")} yes={t("ownerLink.panel.another")} onYes={make} /> : makeButton)}
        {isOpen && (
          <Confirm
            trigger={
              <Button type="button" variant="ghost" pending={pending && pressed === "revoke"} disabled={pending && pressed !== "revoke"}>
                {t("ownerLink.panel.revoke")}
              </Button>
            }
            question={t("ownerLink.panel.revokeTitle")}
            body={t("ownerLink.panel.revokeBody")}
            yes={t("ownerLink.panel.revoke")}
            onYes={revoke}
          />
        )}
      </div>
    </>
  );
}
