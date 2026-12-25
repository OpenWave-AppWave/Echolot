"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { SegmentedControl } from "@/components/segmented-control";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusIfLost, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import { makeTokenAction, revokeTokenAction } from "../actions/token";

const PLACES = ["next", "node"] as const;
type Place = (typeof PLACES)[number];

/** Makes and withdraws the token with which the app of the website sends visits of bots, and gives the code that sends them. */
export function TokenButtons({ siteId, isOn, snippets, tokenName }: { siteId: string; isOn: boolean; snippets: Record<Place, string>; tokenName: string }) {
  const [t, all, toast] = [useTranslations("botLogs.live"), useTranslations(), useToast()];
  /** Only here, and only until the page is left: the server keeps a hash. */
  const [token, setToken] = useState<string>();
  const [place, setPlace] = useState<Place>("next");
  const [pending, startTransition] = useTransition();
  const [pressed, setPressed] = useState<"make" | "revoke">();
  const made = useRef<HTMLDivElement>(null);
  const shown = isOn ? token : undefined;
  // The token is what the person made it for, and its button has just been replaced by one that asks first.
  useEffect(() => {
    if (shown) made.current?.querySelector("input")?.focus();
  }, [shown]);
  // Runs when the step has ended, also when it took these buttons with it.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const make = () => {
    setPressed("make");
    startTransition(async () => {
      const result = await settle(makeTokenAction)(siteId);
      if (result.ok) setToken(result.token);
      else toast({ title: all(`errors.${result.error}`), variant: "error" });
    });
  };
  const revoke = () => {
    setPressed("revoke");
    startTransition(async () => {
      const result = await settle(revokeTokenAction)(siteId);
      if (result.ok) setToken(undefined);
      toast(result.ok ? { title: t("revoked") } : { title: all(`errors.${result.error}`), variant: "error" });
    });
  };
  const makeButton = (
    <Button type="button" variant="secondary" pending={pending && pressed === "make"} disabled={pending && pressed !== "make"} onClick={isOn ? undefined : make}>
      {t(isOn ? "another" : "make")}
    </Button>
  );
  return (
    <>
      {shown && (
        <div ref={made} className="grid gap-2" role="status">
          <CopyField value={shown} label={t("token")} />
          <p className="text-text-secondary">{t("once", { name: tokenName })}</p>
        </div>
      )}
      {isOn && (
        <div className="grid min-w-0 justify-items-start gap-3">
          <SegmentedControl label={t("where")} items={PLACES.map((value) => ({ value, label: t(value) }))} value={place} onValueChange={(value) => setPlace(value as Place)} />
          <div className="w-full">
            <Textarea id="log-snippet" label={t(`${place}Code`)} help={t(`${place}Help`)} readOnly rows={12} wrap="off" spellCheck={false} className="font-mono text-xs" value={snippets[place]} />
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => navigator.clipboard.writeText(snippets[place]).then(() => toast({ title: all("common.copied") }), () => toast({ variant: "error", title: all("common.copyFailed") }))}
          >
            {t("copyCode")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {isOn ? <Confirm trigger={makeButton} question={t("anotherTitle")} body={t("anotherBody")} yes={t("another")} onYes={make} /> : makeButton}
        {isOn && (
          <Confirm
            trigger={
              <Button type="button" variant="ghost" pending={pending && pressed === "revoke"} disabled={pending && pressed !== "revoke"}>
                {t("revoke")}
              </Button>
            }
            question={t("revokeTitle")}
            body={t("revokeBody")}
            yes={t("revoke")}
            onYes={revoke}
          />
        )}
      </div>
    </>
  );
}
