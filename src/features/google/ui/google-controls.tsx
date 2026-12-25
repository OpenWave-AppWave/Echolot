"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, useEffect, useRef, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { GoogleKind } from "@/platform/db/schema";
import { reasonText } from "@/platform/providers/reasons";
import { focusContent, focusIfLost, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import { checkByLinkAction, chooseByLinkAction, finishByLinkAction, signInByLinkAction } from "../actions/owner-link";
import { changeGoogleAction, checkGoogleAction, chooseGoogleAction, signInGoogleAction } from "../actions/connect";

type Variant = ComponentProps<typeof Button>["variant"];
const EVERY_MS = 60_000;
/** Who looks: a member at a site, or the owner of a website with a connect link, who learns no id of the site. */
type Door = { siteId: string; token?: undefined } | { token: string; siteId?: undefined };
const check = ({ siteId, token }: Door) => (token === undefined ? checkGoogleAction(siteId) : checkByLinkAction(token));

/** Looks at Google when the page opens, and every minute while something waits for access. */
export function GoogleWatch({ waits, first, ...door }: Door & { waits: boolean; first: boolean }) {
  const t = useTranslations("google");
  const [looked, setLooked] = useState(false);
  const { siteId, token } = door;
  useEffect(() => {
    void settle(check)({ siteId, token } as Door).then(() => setLooked(true));
  }, [siteId, token]);
  useEffect(() => {
    if (!waits) return;
    const timer = setInterval(() => document.visibilityState === "visible" && void settle(check)({ siteId, token } as Door), EVERY_MS);
    return () => clearInterval(timer);
  }, [siteId, token, waits]);
  return (
    <p role="status" className="text-sm text-text-secondary empty:hidden">
      {first && !looked && t("looking")}
    </p>
  );
}

/** A button that does one thing; what it did shows on the page, a refusal in a toast. */
function Act({ run, label, working, done, question, name, variant, size = "sm" }: {
  run: () => Promise<{ ok: boolean; error?: string }>;
  label: string;
  /** The label while it works, when the wait is long enough to read it. */
  working?: string;
  /** Said when it is done but the page may look the same. */
  done?: string;
  /** Asked first. */
  question?: { title: string; body: string };
  name?: string;
  variant?: Variant;
  size?: "sm" | "default";
}) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const pressed = useRef(false);
  // The button, or the question with it, may go away with what it did; one that stays keeps the focus.
  useEffect(
    () => () => {
      if (pressed.current) focusIfLost();
    },
    [],
  );
  const act = () => {
    pressed.current = true;
    startTransition(async () => {
      const result = await settle(run)();
      if (!result.ok) toast({ title: t(`errors.${result.error}`), variant: "error" });
      else if (done) toast({ title: done });
    });
  };
  const shown = (
    <Button
      type="button"
      size={size}
      variant={variant}
      pending={pending}
      pendingLabel={working}
      aria-label={name && `${label}: ${name}`}
      onClick={question ? undefined : act}
    >
      {label}
    </Button>
  );
  return question ? <Confirm trigger={shown} question={question.title} body={question.body} yes={label} onYes={act} /> : shown;
}

export function ChangeButton({ siteId, kind, change, label, name, kept }: { siteId: string; kind: GoogleKind; change: "skip" | "unskip" | "disconnect"; label: string; name: string; /** Data was collected and stays. */ kept: boolean }) {
  const t = useTranslations("google");
  return (
    <Act
      // With a question the button is another element: a new one, so that the focus is not lost with the old.
      key={String(change === "disconnect")}
      run={() => changeGoogleAction(siteId, kind, change)}
      label={label}
      name={name}
      variant={change === "unskip" ? "secondary" : "ghost"}
      question={change === "disconnect" ? { title: t("disconnectTitle", { source: name }), body: kept ? `${t("disconnectBody")} ${t("kept")}` : t("disconnectBody") } : undefined}
    />
  );
}

export function CheckButton({ variant, label, name, ...door }: Door & { variant: Variant; label: string; name?: string }) {
  const t = useTranslations("google");
  return <Act run={() => check(door)} working={t("working")} done={t("checked")} label={label} name={name} variant={variant} size={name ? "sm" : "default"} />;
}

export function SignInButton({ variant, label, name, ...door }: Door & { variant: Variant; label: string; name?: string }) {
  const t = useTranslations("google");
  const run = async () => {
    const result = await (door.token === undefined ? signInGoogleAction(door.siteId) : signInByLinkAction(door.token));
    if (result.ok) window.location.assign(result.url);
    return result;
  };
  return <Act run={run} working={t("opening")} label={label} name={name} variant={variant} size={name ? "sm" : "default"} />;
}

/** The owner says that this is all there is to connect. */
export function FinishButton({ token, variant, label }: { token: string; variant: Variant; label: string }) {
  return <Act run={() => finishByLinkAction(token)} label={label} variant={variant} size="default" />;
}

type Choosable = { kind: GoogleKind; name: string; options: { value: string; label: string; hint?: string }[]; proposed: string };

/** The suggested properties of the sources that wait, confirmed with one button. A GA4 property can also be named by its number. */
export function ChooseForm({ sources, numbered, variant, ...door }: Door & { sources: Choosable[]; numbered: boolean; variant: Variant }) {
  const t = useTranslations();
  const toast = useToast();
  const [chosen, setChosen] = useState<Partial<Record<GoogleKind, string>>>({});
  const [number, setNumber] = useState("");
  const [error, setError] = useState<{ text: string; number?: boolean }>();
  const [pending, startTransition] = useTransition();
  const listing = sources.some(({ options }) => options.length);
  // Its error stands under the field and is read when the field is entered.
  useEffect(() => {
    if (error?.number) document.getElementById("google-number")?.focus();
  }, [error]);
  const valueOf = ({ kind, proposed }: Choosable) => chosen[kind] ?? proposed;
  const submit = () =>
    startTransition(async () => {
      setError(undefined);
      const listed = sources.filter((one) => one.options.length && !(one.kind === "ga4" && number.trim())).map((one) => ({ kind: one.kind, property: valueOf(one) })).filter(({ property }) => property);
      const values = [...listed, ...(number.trim() ? [{ kind: "ga4" as const, number: number.trim() }] : [])];
      if (!values.length) return setError(listing ? { text: t(numbered ? "google.chooseFirst" : "google.choose") } : { text: t("google.typeNumber"), number: true });
      const result = await (door.token === undefined ? settle(chooseGoogleAction)(door.siteId, values) : settle(chooseByLinkAction)(door.token, values));
      if (result.ok) {
        setNumber("");
        toast({ title: t("google.connectedToast") });
        focusContent();
      } else setError({ text: "detail" in result ? reasonText(t, result.detail) : t(`errors.${result.error}`), number: "kind" in result && result.kind === "ga4" && Boolean(number.trim()) });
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
          <Field id="google-number" label={t("google.number")} help={t("google.numberHelp")} inputMode="numeric" autoComplete="off" maxLength={40} value={number} onChange={(event) => setNumber(event.target.value)} error={error?.number ? error.text : undefined} />
        </div>
      )}
      <FormMessage error={error?.number ? undefined : error?.text} />
      <div>
        <Button type="submit" variant={variant} pending={pending} pendingLabel={t("google.working")}>
          {t("google.connect")}
        </Button>
      </div>
    </form>
  );
}
