"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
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
  const make = () =>
    startTransition(async () => {
      const made = await settle(createLinkAction)(siteId);
      if (made.ok) setUrl(made.url);
      else toast({ title: t(`errors.${made.error}`), variant: "error" });
      focusIfLost();
    });
  const revoke = () =>
    startTransition(async () => {
      const result = await settle(revokeLinkAction)(siteId);
      if (result.ok) setUrl(undefined);
      toast(result.ok ? { title: t("ownerLink.panel.revoked") } : { title: t(`errors.${result.error}`), variant: "error" });
      focusIfLost();
    });
  const makeButton = (
    <Button type="button" variant="secondary" pending={pending} onClick={isOpen ? undefined : make}>
      {t(isOpen ? "ownerLink.panel.another" : "ownerLink.panel.make")}
    </Button>
  );
  return (
    <>
      {isOpen && url && (
        <div className="grid max-w-2xl gap-2" role="status">
          <CopyField value={url} label={t("ownerLink.panel.title")} />
          <p className="text-sm text-text-secondary">{t("ownerLink.panel.once")}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {canConnect && (isOpen ? <Confirm trigger={makeButton} question={t("ownerLink.panel.anotherTitle")} body={t("ownerLink.panel.anotherBody")} yes={t("ownerLink.panel.another")} onYes={make} /> : makeButton)}
        {isOpen && (
          <Confirm
            trigger={
              <Button type="button" variant="ghost" disabled={pending}>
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
