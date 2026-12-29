"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { DateField } from "@/components/date-field";
import { Field } from "@/components/field";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { settle } from "@/lib/settle";
import { lookAtPlaceAction, savePlaceAction } from "../actions/places";

type State = "todo" | "sent" | "linked" | "gone" | "dropped";
const DROPS = ["refused", "no_answer", "not_for_us", "wants_payment", "competitor", "other"] as const;
type Place = { id: string; state: State; dropReason: (typeof DROPS)[number] | null; note: string | null; nextOn: string | null; pageUrl: string | null; isPaid: boolean; isPlain: boolean; draft: string | null; written: string | null };

/** What a person says of a place, and the message they send themselves. "There is a link" and "the link is gone" are not theirs to say. */
export function PlaceForm({ siteId, place, canLook, language }: { siteId: string; place: Place; canLook: boolean; language: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [looking, startLooking] = useTransition();
  const [state, setState] = useState<string>(place.state);
  const [dropReason, setDropReason] = useState<string>(place.dropReason ?? "refused");
  const [draft, setDraft] = useState(place.draft ?? place.written ?? "");
  const [isPaid, setIsPaid] = useState(place.isPaid);
  const [error, setError] = useState<string>();
  const isSeen = place.state === "linked" || place.state === "gone";
  const save = (form: HTMLFormElement) =>
    startTransition(async () => {
      setError(undefined);
      const data = new FormData(form);
      const text = (name: string) => `${data.get(name) ?? ""}`;
      const result = await settle(savePlaceAction)(siteId, place.id, {
        state: state === place.state && (isSeen || state !== "dropped") ? null : (state as "todo" | "sent" | "dropped"), dropReason: state === "dropped" ? (dropReason as (typeof DROPS)[number]) : null,
        note: text("note"), nextOn: text("nextOn"), pageUrl: text("pageUrl"), isPaid, draft: draft === place.written ? null : draft,
      });
      if (result.ok) return toast({ title: t("links.form.saved") });
      if (result.error !== "link_page_elsewhere") return toast({ variant: "error", title: t(`errors.${result.error}`) });
      setError(result.error);
      document.getElementById("place-page")?.focus();
    });
  return (
    <form method="post" noValidate className="grid gap-5" onSubmit={(event) => { event.preventDefault(); save(event.currentTarget); }}>
      {(place.written ?? place.draft) !== null && (
        <div className="grid justify-items-start gap-3">
          <div className="w-full"><Textarea id="place-draft" rows={9} maxLength={5000} lang={language} label={t("links.form.draft")} help={t("links.form.draftHelp")} value={draft} onChange={(event) => setDraft(event.target.value)} /></div>
          <Button type="button" variant="secondary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(draft);
              toast({ title: t("common.copied") });
            } catch {
              toast({ variant: "error", title: t("common.copyFailed") });
            }
          }}>{t("links.form.copy")}</Button>
        </div>
      )}
      <div className="grid gap-1.5">
        <Label htmlFor="place-state">{t("links.form.state")}</Label>
        <Select id="place-state" value={state} onValueChange={setState} options={[...(isSeen ? [{ value: place.state, label: t(`links.states.${place.state}`) }] : []), ...(["todo", "sent", "dropped"] as const).map((value) => ({ value, label: t(`links.states.${value}`) }))]} />
      </div>
      {state === "dropped" && (
        <div className="grid gap-1.5">
          <Label htmlFor="place-reason">{t("links.form.reason")}</Label>
          <Select id="place-reason" value={dropReason} onValueChange={setDropReason} options={DROPS.map((value) => ({ value, label: t(`links.drops.${value}`) }))} />
        </div>
      )}
      {state === "sent" && <DateField name="nextOn" id="place-next" label={t("links.form.nextOn")} help={t("links.form.nextOnHelp")} defaultValue={place.nextOn ?? ""} />}
      <Field id="place-page" name="pageUrl" type="url" inputMode="url" autoComplete="off" maxLength={2048} label={t("links.form.page")} help={t("links.form.pageHelp")} defaultValue={place.pageUrl ?? ""} error={error && t(`errors.${error}`)} />
      <Textarea id="place-note" name="note" rows={3} maxLength={2000} label={t("links.form.note")} defaultValue={place.note ?? ""} />
      <div className="grid gap-1">
        <label className="flex min-h-11 items-center gap-2 text-sm"><Checkbox checked={isPaid} aria-describedby="place-paid-help" onChange={(event) => setIsPaid(event.target.checked)} />{t("links.form.paid")}</label>
        {(isPaid || place.isPlain) && <p id="place-paid-help" className="text-xs text-muted-foreground">{t(place.isPlain ? "links.form.plain" : "links.form.paidHelp")}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" pending={pending}>{t("links.form.save")}</Button>
        {canLook && <Button type="button" variant="secondary" pending={looking} onClick={() => startLooking(async () => {
          const result = await settle(lookAtPlaceAction)(siteId, place.id);
          toast(result.ok ? { title: t("links.form.lookStarted") } : { variant: "error", title: t(`errors.${result.error}`) });
        })}>{t("links.form.look")}</Button>}
      </div>
    </form>
  );
}
