"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, useEffect, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { GoogleKind } from "@/platform/db/schema";
import { reasonText } from "@/platform/providers/reasons";
import { focusContent, settle } from "@/lib/settle";
import { changeGoogleAction, checkGoogleAction, chooseGoogleAction, signInGoogleAction } from "../actions/connect";

type Variant = ComponentProps<typeof Button>["variant"];
const EVERY_MS = 60_000;

/** Looks at Google when the page opens, and every minute while something waits for access. */
export function GoogleWatch({ siteId, waits, first }: { siteId: string; waits: boolean; first: boolean }) {
  const t = useTranslations("google");
  const [looked, setLooked] = useState(false);
  useEffect(() => {
    void settle(checkGoogleAction)(siteId).then(() => setLooked(true));
  }, [siteId]);
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(() => document.visibilityState === "visible" && void settle(checkGoogleAction)(siteId), EVERY_MS);
    return () => clearInterval(timer);
  }, [siteId, waits]);
  return (
    <p role="status" className="text-sm text-text-secondary empty:hidden">
      {first && !looked && t("looking")}
    </p>
  );
}

/** A button that does one thing; what it did shows on the page, a refusal in a toast. */
function Act({ run, label, name, variant, size = "sm" }: { run: () => Promise<{ ok: boolean; error?: string }>; label: string; name?: string; variant?: Variant; size?: "sm" | "default" }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      pending={pending}
      pendingLabel={t("google.working")}
      aria-label={name && `${label}: ${name}`}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(run)();
          if (!result.ok) toast({ title: t(`errors.${result.error}`), variant: "error" });
          else focusContent();
        })
      }
    >
      {label}
    </Button>
  );
}

export function ChangeButton({ siteId, kind, change, label, name }: { siteId: string; kind: GoogleKind; change: "skip" | "unskip" | "disconnect"; label: string; name: string }) {
  return <Act run={() => changeGoogleAction(siteId, kind, change)} label={label} name={name} variant={change === "unskip" ? "secondary" : "ghost"} />;
}

export function CheckButton({ siteId, variant, label, name }: { siteId: string; variant: Variant; label: string; name?: string }) {
  return <Act run={() => checkGoogleAction(siteId)} label={label} name={name} variant={variant} size={name ? "sm" : "default"} />;
}

export function SignInButton({ siteId, variant, label, name }: { siteId: string; variant: Variant; label: string; name?: string }) {
  const run = async () => {
    const result = await signInGoogleAction(siteId);
    if (result.ok) window.location.assign(result.url);
    return result;
  };
  return <Act run={run} label={label} name={name} variant={variant} size={name ? "sm" : "default"} />;
}

type Choosable = { kind: GoogleKind; name: string; options: { value: string; label: string; hint?: string }[]; proposed: string };

/** The suggested properties of the sources that wait, confirmed with one button. A GA4 property can also be named by its number. */
export function ChooseForm({ siteId, sources, numbered }: { siteId: string; sources: Choosable[]; numbered: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const [chosen, setChosen] = useState<Partial<Record<GoogleKind, string>>>({});
  const [number, setNumber] = useState("");
  const [error, setError] = useState<{ text: string; number?: boolean }>();
  const [pending, startTransition] = useTransition();
  const valueOf = ({ kind, proposed }: Choosable) => chosen[kind] ?? proposed;
  const submit = () =>
    startTransition(async () => {
      setError(undefined);
      const listed = sources.filter((one) => one.options.length && !(one.kind === "ga4" && number.trim())).map((one) => ({ kind: one.kind, property: valueOf(one) })).filter(({ property }) => property);
      const values = [...listed, ...(number.trim() ? [{ kind: "ga4" as const, number: number.trim() }] : [])];
      if (!values.length) return setError({ text: t("google.chooseFirst") });
      const result = await settle(chooseGoogleAction)(siteId, values);
      if (result.ok) {
        setNumber("");
        toast({ title: t("google.connectedToast") });
        focusContent();
      } else setError({ text: "detail" in result ? reasonText(t, result.detail) : t(`errors.${result.error}`), number: Boolean(number.trim()) });
    });
  return (
    <form
      method="post"
      className="grid gap-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {sources.filter(({ options }) => options.length).map((one) => (
        <div key={one.kind} className="grid max-w-md gap-1.5">
          <Label htmlFor={`google-${one.kind}`}>{t("google.property", { source: one.name })}</Label>
          <Select id={`google-${one.kind}`} options={one.options} value={valueOf(one)} onValueChange={(value) => setChosen({ ...chosen, [one.kind]: value })} placeholder={t("google.choose")} />
        </div>
      ))}
      {numbered && (
        <div className="max-w-md">
          <Field id="google-number" label={t("google.number")} help={t("google.numberHelp")} inputMode="numeric" autoComplete="off" maxLength={40} value={number} onChange={(event) => setNumber(event.target.value)} />
        </div>
      )}
      <FormMessage error={error?.text} />
      <div>
        <Button type="submit" variant={sources.some(({ options }) => options.length) ? "default" : "secondary"} pending={pending} pendingLabel={t("google.working")}>
          {t("google.connect")}
        </Button>
      </div>
    </form>
  );
}
