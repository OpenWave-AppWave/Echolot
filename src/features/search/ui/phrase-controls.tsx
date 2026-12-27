"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { focusContent, focusIfLost, settle } from "@/lib/settle";
import { Confirm } from "@/platform/shell/confirm";
import type { Purpose } from "@/platform/db/schema";
import { attachAction, followAction, proposeAction, stopAction } from "../actions/phrases";
import { MOST, USUAL } from "../limits";

type Choice = { id: string; text: string; purpose: Purpose; /** Its service and its source, in words. */ about: string };

/** Looks for phrases in every source and opens the list to choose from. */
export function ProposeButton({ siteId, primary }: { siteId: string; primary?: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant={primary ? "default" : "secondary"}
      pending={pending}
      pendingLabel={t("positions.proposing")}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(proposeAction)(siteId);
          if (!result.ok) return toast({ title: t(`errors.${result.error}`), variant: "error" });
          router.push(`/sites/${siteId}/google?choose=${result.ranked ? "1" : "partial"}`);
          focusContent();
        })
      }
    >
      {t("positions.propose")}
    </Button>
  );
}

/** The one screen on which the phrases are approved: what sells and what advises, each with its source. */
export function Chooser({ siteId, followed, list, paused }: { siteId: string; followed: number; list: Choice[]; paused: boolean }) {
  const t = useTranslations();
  const toast = useToast();
  const router = useRouter();
  const [chosen, setChosen] = useState(() => new Set(followed ? [] : list.slice(0, USUAL).map(({ id }) => id)));
  const [purposes, setPurposes] = useState(() => new Map(list.map(({ id, purpose }) => [id, purpose])));
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const left = MOST - followed;
  const back = `/sites/${siteId}/google`;
  const submit = async () => {
    setError(undefined);
    const result = await settle(followAction)(siteId, list.filter(({ id }) => chosen.has(id)).map(({ id }) => ({ id, purpose: purposes.get(id)! })));
    if (!result.ok) return setError(t(`errors.${result.error}`));
    toast({ title: t(paused ? "positions.choose.donePaused" : "positions.choose.done") });
    router.push(back);
    focusContent();
  };
  return (
    <form
      method="post"
      noValidate
      className="grid grid-cols-1 min-w-0 max-w-3xl gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(submit);
      }}
    >
      {(["offer", "advice"] as const).map((purpose) => {
        const rows = list.filter(({ id }) => purposes.get(id) === purpose);
        const other = purpose === "offer" ? "advice" : "offer";
        return (
          <fieldset key={purpose} className="grid grid-cols-1 min-w-0 gap-1" data-testid={`phrases-${purpose}`}>
            <legend className="text-sm font-medium">{t(`positions.groups.${purpose}`)}</legend>
            <p className="pb-1 text-sm text-text-secondary">{rows.length ? t(`positions.groupsAbout.${purpose}`) : t("positions.choose.noneHere")}</p>
            <ul className="grid grid-cols-1">
              {rows.map(({ id, text, about }) => (
                <li key={id} className="flex min-w-0 items-start justify-between gap-3 border-b py-1">
                  <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3 py-1.5 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={chosen.has(id)}
                      onChange={(event) => {
                        const next = new Set(chosen);
                        if (event.target.checked) next.add(id);
                        else next.delete(id);
                        setChosen(next);
                        setError(undefined);
                      }}
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {text}
                      <span className="block text-xs text-muted-foreground">{about}</span>
                    </span>
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`${t(`positions.moveTo.${other}`)}: ${text}`}
                    onClick={(event) => {
                      // The row goes to the other list; the keyboard goes on with the one beside it.
                      const li = event.currentTarget.closest("li");
                      (li?.nextElementSibling ?? li?.previousElementSibling)?.querySelector("button")?.focus();
                      setPurposes(new Map(purposes).set(id, other));
                      focusIfLost();
                    }}
                  >
                    {t(`positions.moveTo.${other}`)}
                  </Button>
                </li>
              ))}
            </ul>
          </fieldset>
        );
      })}
      <div className="grid justify-items-start gap-3">
        <p className="text-sm" aria-live="polite" data-testid="chosen">{t("positions.choose.count", { count: chosen.size, left })}</p>
        <p role="alert" className="text-sm text-destructive empty:hidden">{error ?? (chosen.size > left ? t("errors.too_many_phrases") : "")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={pending}>{t("positions.choose.yes")}</Button>
          <Link href={back} onClick={focusContent} className={buttonVariants({ variant: "secondary" })}>{t("common.cancel")}</Link>
        </div>
      </div>
    </form>
  );
}

/** One more phrase of those the app knows, or a new look for more of them. */
export function AddPhrase({ siteId, list }: { siteId: string; list: Choice[] }) {
  const t = useTranslations();
  const toast = useToast();
  const [value, setValue] = useState("");
  const [pending, startTransition] = useTransition();
  const chosen = list.find(({ id }) => id === value);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Combobox id="phrase-to-add" className="w-full max-w-sm min-w-0" aria-label={t("positions.add.label")} placeholder={t("positions.add.pick")} value={chosen ? value : ""} onValueChange={setValue} options={list.map(({ id, text }) => ({ value: id, label: text }))} />
      <Button
        type="button"
        pending={pending}
        disabled={!chosen}
        aria-describedby={chosen ? undefined : "phrase-to-add-why"}
        onClick={() =>
          startTransition(async () => {
            const result = await settle(followAction)(siteId, [{ id: chosen!.id, purpose: chosen!.purpose }]);
            if (!result.ok) return toast({ title: t(`errors.${result.error}`), variant: "error" });
            setValue("");
            // The button waits for the next choice now, and could not keep the focus.
            document.getElementById("phrase-to-add")?.focus();
            toast({ title: t("positions.add.done", { phrase: chosen!.text }) });
          })
        }
      >
        {t("positions.add.yes")}
      </Button>
      <ProposeButton siteId={siteId} />
      {!chosen && <p id="phrase-to-add-why" className="w-full text-sm text-text-secondary">{t(list.length ? "positions.add.why" : "positions.choose.none")}</p>}
    </div>
  );
}

export function StopButton({ siteId, id, text }: { siteId: string; id: string; text: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  // The row goes with its button.
  useEffect(() => (pending ? focusIfLost : undefined), [pending]);
  return (
    <Confirm
      trigger={<Button type="button" variant="ghost" pending={pending} aria-label={`${t("positions.stop")}: ${text}`}>{t("positions.stop")}</Button>}
      question={t("positions.stopAsk", { phrase: text })}
      body={t("positions.stopBody")}
      yes={t("positions.stopYes")}
      onYes={() =>
        startTransition(async () => {
          const result = await settle(stopAction)(siteId, id);
          if (!result.ok) toast({ title: t(`errors.${result.error}`), variant: "error" });
        })
      }
    />
  );
}

/** Which question of customers the phrase belongs to, as a person says it. */
export function AttachTopic({ siteId, id, topicId, topics }: { siteId: string; id: string; topicId: string | null; topics: { id: string; question: string }[] }) {
  const t = useTranslations();
  const toast = useToast();
  const [value, setValue] = useState(topicId ?? "");
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Combobox className="w-full max-w-sm min-w-0" aria-label={t("positions.topic.label")} placeholder={t("positions.topic.pick")} value={value} onValueChange={setValue} options={topics.map((one) => ({ value: one.id, label: one.question }))} />
      <Button
        type="button"
        variant="secondary"
        pending={pending}
        onClick={() =>
          startTransition(async () => {
            const result = value ? await settle(attachAction)(siteId, id, value) : { ok: false as const, error: "no_topic_chosen" };
            toast(result.ok ? { title: t("positions.topic.saved") } : { title: t(`errors.${result.error}`), variant: "error" });
          })
        }
      >
        {t("positions.topic.save")}
      </Button>
    </div>
  );
}
