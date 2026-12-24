"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import type { Result } from "@/platform/auth/access";
import { SOURCE_TYPES, type SourceType, type Verdict, VERDICTS } from "@/platform/db/answer-kinds";
import { addLookalikeAction, decideAction, dropLookalikeAction, readAnswersAction, ruleAction, typeDomainAction } from "../actions/answers";

/** Sends one correction. A failure is a message; what the page shows afterwards is what was stored. `done` is said where the page does not show it at once. */
function useCorrection() {
  const t = useTranslations();
  const toast = useToast();
  const [pending, start] = useTransition();
  const send = (act: () => Promise<Result>, done: string | null, after?: () => void) =>
    start(async () => {
      const result = await settle(act)();
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      if (done) toast({ title: done });
      after?.();
    });
  return { pending, send };
}

export function ReadAnswers({ siteId, again }: { siteId: string; again: boolean }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  return (
    <Button type="button" variant="secondary" pending={pending} onClick={() => send(() => readAnswersAction(siteId), t("readStarted"), focusContent)}>
      {t(again ? "readAgain" : "read")}
    </Button>
  );
}

type Statement = { answerId: string; key: string };
type Choice = Verdict | "market" | "other_firm" | "proposed";
/** The pressed button goes away, the row stays: the keyboard goes on from it, and a screen reader says what it holds now. */
const toRow = (inside: HTMLElement | null) => inside?.closest<HTMLElement>("[data-row]")?.focus({ preventScroll: true });

/** The word of a person about a statement: they agree with what is proposed, or say what it is instead. */
export function Decide({ siteId, statements, about, verdict, isPrice, decided }: { siteId: string; statements: Statement[]; /** The statement in words, for a screen reader. */ about: string; verdict: Verdict | null; isPrice: boolean; decided: boolean }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  const here = useRef<HTMLDivElement>(null);
  const choose = (choice: Choice) => send(() => decideAction(siteId, { statements, verdict: choice }), null, () => toRow(here.current));
  const choices: Choice[] = [...VERDICTS, ...(isPrice ? (["market", "other_firm"] as const) : [])];
  return (
    <div ref={here} className="flex flex-wrap items-center gap-2">
      {verdict && !decided && (
        <Button type="button" size="sm" variant="secondary" disabled={pending} aria-label={t("agreeWith", { about })} onClick={() => choose(verdict)}>
          {t("agree")}
        </Button>
      )}
      <div className="w-44">
        <Select value="" disabled={pending} placeholder={t("change")} aria-label={t("changeOf", { about })} options={choices.filter((one) => one !== verdict).map((value) => ({ value, label: t(`choices.${value}`) }))} onValueChange={(value) => value && choose(value as Choice)} />
      </div>
      {decided && (
        <Button type="button" size="sm" variant="ghost" disabled={pending} aria-label={t("takeBackOf", { about })} onClick={() => choose("proposed")}>
          {t("takeBack")}
        </Button>
      )}
    </div>
  );
}

/** Whose name stands in an answer. */
export function Rule({ siteId, answerId, about, isUs }: { siteId: string; answerId: string; about: string; isUs: boolean | null }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  const here = useRef<HTMLDivElement>(null);
  const say = (next: boolean | null) => send(() => ruleAction(siteId, answerId, next), null, () => toRow(here.current));
  return (
    <div ref={here} className="flex flex-wrap items-center gap-2">
      {isUs !== true && <Button type="button" size="sm" variant="secondary" disabled={pending} aria-label={t("isUsIn", { about })} onClick={() => say(true)}>{t("isUs")}</Button>}
      {isUs !== false && <Button type="button" size="sm" variant="secondary" disabled={pending} aria-label={t("isNotUsIn", { about })} onClick={() => say(false)}>{t("isNotUs")}</Button>}
      {isUs !== null && <Button type="button" size="sm" variant="ghost" disabled={pending} aria-label={t("takeBackOf", { about })} onClick={() => say(null)}>{t("takeBack")}</Button>}
    </div>
  );
}

export function DomainType({ siteId, host, type }: { siteId: string; host: string; type: SourceType | null }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  return (
    <div className="w-48">
      <Select value={type ?? ""} disabled={pending} placeholder={t("untyped")} aria-label={t("typeOf", { host })} options={SOURCE_TYPES.map((value) => ({ value, label: t(`types.${value}`) }))} onValueChange={(value) => value && value !== type && send(() => typeDomainAction(siteId, host, value), t("decided"))} />
    </div>
  );
}

export function AddLookalike({ siteId }: { siteId: string }) {
  const all = useTranslations();
  const t = useTranslations("analysis");
  const toast = useToast();
  const [kind, setKind] = useState<"words" | "host">("words");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form
      method="post"
      className="grid items-start gap-5 @xl:grid-cols-[13rem_minmax(0,1fr)]"
      onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          setError(undefined);
          const result = await settle(addLookalikeAction)(siteId, { kind, value });
          if (!result.ok) return setError(result.error);
          setValue("");
          toast({ title: t("lookalikeAdded") });
        });
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="lookalike-kind">{t("lookalikeKind")}</Label>
        <Select id="lookalike-kind" value={kind} options={(["words", "host"] as const).map((one) => ({ value: one, label: t(`lookalikeKinds.${one}`) }))} onValueChange={(next) => setKind(next as typeof kind)} />
      </div>
      <Field id="lookalike-value" label={t(`lookalikeValue.${kind}`)} help={t(`lookalikeHelp.${kind}`)} required maxLength={200} value={value} onChange={(event) => setValue(event.target.value)} />
      <div className="grid justify-items-start gap-3 @xl:col-span-2">
        <FormMessage error={error && all(`errors.${error}`)} />
        <Button type="submit" variant="secondary" pending={pending}>{t("lookalikeAdd")}</Button>
      </div>
    </form>
  );
}

export function DropLookalike({ siteId, kind, value }: { siteId: string; kind: "words" | "host"; value: string }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  return (
    <Button type="button" size="sm" variant="ghost" disabled={pending} aria-label={t("lookalikeDropOf", { value })} onClick={() => send(() => dropLookalikeAction(siteId, { kind, value }), t("lookalikeDropped"), () => document.getElementById("lookalikes")?.focus())}>
      {t("lookalikeDrop")}
    </Button>
  );
}
