"use client";

import { useTranslations } from "next-intl";
import { createContext, type ReactNode, use, useEffect, useRef, useState, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { SegmentedControl } from "@/components/segmented-control";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { focusIfLost, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import type { LiveSource } from "@/platform/db/schema";
import { makePluginAction, makeTokenAction, revokeTokenAction } from "../actions/token";

const PLACES = ["server", "next", "node"] as const;
type Place = (typeof PLACES)[number] | "wordpress";
const kindOf = (place: Place): LiveSource => (place === "server" || place === "wordpress" ? place : "app");

/** Only in the page, and only until it is left: the server keeps a hash. */
type Made = { token: string; place: Place };
const Kept = createContext<[Made | undefined, (made: Made | undefined) => void] | null>(null);
/** Holds the new token while the card draws its way in another place, which starts the buttons anew. */
export const KeepToken = ({ children }: { children: ReactNode }) => <Kept value={useState<Made>()}>{children}</Kept>;

/** Makes and withdraws the token with which the server or the app of the website sends visits of bots, and gives what sends them. `kind`: what the token is for that works now. `places`: what may be chosen here, first the one to start on. */
export function TokenButtons({ siteId, kind, places = PLACES, snippets, tokenName, scriptUrl }: { siteId: string; kind: LiveSource | null; places?: readonly Place[]; snippets: Record<(typeof PLACES)[number], string>; tokenName: string; scriptUrl: string }) {
  const [t, all, toast] = [useTranslations("botLogs.live"), useTranslations(), useToast()];
  const own = useState<Made>();
  const [held, setHeld] = use(Kept) ?? own;
  const [place, setPlace] = useState<Place>(() => [held?.place, ...places].find((one) => one && places.includes(one) && kindOf(one) === kind) ?? places[0]);
  const [pending, startTransition] = useTransition();
  const [pressed, setPressed] = useState<"make" | "revoke">();
  const made = useRef<HTMLDivElement>(null);
  const isOn = kind !== null;
  /** The token that works now is for this place. */
  const isHere = kind === kindOf(place);
  const shown = isHere ? held?.token : undefined;
  // The token is what the person made it for, and its button has just been replaced by one that asks first.
  useEffect(() => {
    if (shown) made.current?.querySelector("input")?.focus();
  }, [shown]);
  // Runs when the step has ended, also when it took these buttons with it.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  const make = () => {
    setPressed("make");
    startTransition(async () => {
      if (place === "wordpress") {
        const plugin = await settle(makePluginAction)(siteId);
        if (!plugin.ok) return toast({ title: all(`errors.${plugin.error}`), variant: "error" });
        // The token before no longer works, so nothing of it stays here.
        setHeld(undefined);
        const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(plugin.zip), (one) => one.charCodeAt(0))], { type: "application/zip" }));
        Object.assign(document.createElement("a"), { href: url, download: plugin.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return toast({ title: t("pluginMade") });
      }
      const result = await settle(makeTokenAction)(siteId, kindOf(place));
      if (result.ok) setHeld({ token: result.token, place });
      else toast({ title: all(`errors.${result.error}`), variant: "error" });
    });
  };
  const revoke = () => {
    setPressed("revoke");
    startTransition(async () => {
      const result = await settle(revokeTokenAction)(siteId);
      if (result.ok) setHeld(undefined);
      toast(result.ok ? { title: t("revoked") } : { title: all(`errors.${result.error}`), variant: "error" });
    });
  };
  const makeButton = (
    <Button type="button" variant="secondary" pending={pending && pressed === "make"} disabled={pending && pressed !== "make"} onClick={isOn ? undefined : make}>
      {t(place === "wordpress" ? "plugin" : isOn ? "another" : "make")}
    </Button>
  );
  return (
    <>
      {places.length > 1 && <SegmentedControl label={t("where")} items={places.map((value) => ({ value, label: t(value) }))} value={place} onValueChange={(value) => setPlace(value as Place)} />}
      {place === "server" && (
        <p className="text-text-secondary">
          {t("serverAbout")}{" "}
          <a href={scriptUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            {t("readScript")}
          </a>
        </p>
      )}
      {place === "wordpress" && <p className="text-text-secondary">{t("pluginAbout")}</p>}
      {isOn && !isHere && <p className="text-text-secondary">{t(kind === "server" ? "forServer" : kind === "app" ? "forApp" : "forPlugin")}</p>}
      {shown && (
        <div ref={made} className="grid gap-2" role="status">
          <CopyField value={shown} label={t("token")} />
          <p className="text-text-secondary">{t(place === "server" ? "onceServer" : "once", { name: tokenName })}</p>
        </div>
      )}
      {isHere && place !== "wordpress" && (
        <div className="grid min-w-0 justify-items-start gap-3">
          <div className="w-full">
            <Textarea id="log-snippet" label={t(`${place}Code`)} help={t(`${place}Help`)} readOnly rows={place === "server" ? 3 : 12} wrap="off" spellCheck={false} className="font-mono text-xs" value={snippets[place]} />
          </div>
          <Button
            type="button"
            variant="secondary"
            onClick={() => navigator.clipboard.writeText(snippets[place]).then(() => toast({ title: all("common.copied") }), () => toast({ variant: "error", title: all("common.copyFailed") }))}
          >
            {t(place === "server" ? "copyCommands" : "copyCode")}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {isOn ? <Confirm trigger={makeButton} question={t("anotherTitle")} body={t(place === "wordpress" ? "pluginBody" : "anotherBody")} yes={t(place === "wordpress" ? "plugin" : "another")} onYes={make} /> : makeButton}
        {isOn && (
          <Confirm
            trigger={
              <Button type="button" variant="ghost" pending={pending && pressed === "revoke"} disabled={pending && pressed !== "revoke"}>
                {t("revoke")}
              </Button>
            }
            question={t("revokeTitle")}
            body={t(kind === "wordpress" ? "revokePlugin" : "revokeBody")}
            yes={t("revoke")}
            onYes={revoke}
          />
        )}
      </div>
    </>
  );
}
