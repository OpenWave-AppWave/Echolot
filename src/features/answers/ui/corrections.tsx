"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormMessage } from "@/components/form-message";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusContent, focusIfLost, settle } from "@/lib/settle";
import type { Result } from "@/platform/auth/access";
import { SOURCE_TYPES, type SourceType, type Verdict, VERDICTS } from "@/platform/db/answer-kinds";
import { Confirm } from "@/platform/shell/confirm";
import { addLookalikeAction, decideAction, dropLookalikeAction, readAnswersAction, readZeroAction, ruleAction, typeDomainAction } from "../actions/answers";

/** What else rests on such a word of a person: another feature judges it anew. */
export type Corrected = (siteId: string) => Promise<Result>;
const also = async (act: Promise<Result>, corrected: Corrected, siteId: string) => {
  const result = await act;
  return result.ok ? corrected(siteId) : result;
};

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

export function ReadAnswers({ siteId, again = false, zero = false, estimate }: { siteId: string; again?: boolean; /** Point zero, with the facts of its day. */ zero?: boolean; /** What it will cost, in words. */ estimate: ReactNode }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  const name = t(zero ? "zero.read" : again ? "readAgain" : "read");
  return <Confirm trigger={<Button type="button" variant="secondary" pending={pending}>{name}</Button>} question={t("readQuestion")} body={<>{t(zero ? "zero.body" : "readBody")}{estimate}</>} yes={name} onYes={() => send(() => (zero ? readZeroAction : readAnswersAction)(siteId), t("readStarted"), focusContent)} />;
}

type Statement = { answerId: string; key: string };
type Choice = Verdict | "market" | "other_firm" | "proposed";
/**
 * A decided row changes its buttons and may move to the end of the list. The keyboard goes on from the row that stands in its
 * place now, once the page shows what was stored; also when this row is not on the page any more. When its whole list is gone,
 * as with a Sheet of one statement that is no longer about the firm, it goes on from the page.
 */
function usePlace(pending: boolean) {
  const inside = useRef<HTMLDivElement>(null);
  const place = useRef<{ list: Element; at: number }>(null);
  const goOn = () => {
    const { list, at } = place.current ?? {};
    place.current = null;
    if (list && !list.isConnected) focusIfLost();
    else if (list) (list.children[Math.min(at!, list.children.length - 1)] as HTMLElement | undefined)?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!pending) goOn();
  }, [pending]);
  useEffect(() => goOn, []);
  const keep = () => {
    const row = inside.current?.closest("[data-row]");
    const list = row?.parentElement;
    if (list) place.current = { list, at: [...list.children].indexOf(row!) };
  };
  return { inside, keep };
}

/** The word of a person about a statement: they agree with what is proposed, or say what it is instead. */
export function Decide({ siteId, statements, about, verdict, isPrice, decided, moves = false }: { siteId: string; statements: Statement[]; /** The statement in words, for a screen reader. */ about: string; verdict: Verdict | null; isPrice: boolean; decided: boolean; /** The list puts what is decided last, so the change has to be said. */ moves?: boolean }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  const { inside, keep } = usePlace(pending);
  const choose = (choice: Choice) => send(() => decideAction(siteId, { statements, verdict: choice }), moves ? t("decided") : null, keep);
  const choices: Choice[] = [...VERDICTS, ...(isPrice ? (["market", "other_firm"] as const) : [])];
  return (
    <div ref={inside} className="flex flex-wrap items-center gap-2">
      {verdict && !decided && (
        <Button type="button" size="sm" variant="secondary" pending={pending} aria-label={t("agreeWith", { about })} onClick={() => choose(verdict)}>
          {t("agree")}
        </Button>
      )}
      <div className="w-44">
        <Select value="" placeholder={t("change")} aria-label={t("changeOf", { about })} options={choices.filter((one) => one !== verdict).map((value) => ({ value, label: t(`choices.${value}`) }))} onValueChange={(value) => value && !pending && choose(value as Choice)} />
      </div>
      {decided && (
        <Button type="button" size="sm" variant="ghost" pending={pending} aria-label={t("takeBackOf", { about })} onClick={() => choose("proposed")}>
          {t("takeBack")}
        </Button>
      )}
    </div>
  );
}

/** Whose name stands in an answer. */
export function Rule({ siteId, answerId, about, isUs, moves = false }: { siteId: string; answerId: string; about: string; isUs: boolean | null; moves?: boolean }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  const { inside, keep } = usePlace(pending);
  const say = (next: boolean | null) => send(() => ruleAction(siteId, answerId, next), moves ? t("decided") : null, keep);
  return (
    <div ref={inside} className="flex flex-wrap items-center gap-2">
      {isUs !== true && <Button type="button" size="sm" variant="secondary" pending={pending} aria-label={t("isUsIn", { about })} onClick={() => say(true)}>{t("isUs")}</Button>}
      {isUs !== false && <Button type="button" size="sm" variant="secondary" pending={pending} aria-label={t("isNotUsIn", { about })} onClick={() => say(false)}>{t("isNotUs")}</Button>}
      {isUs !== null && <Button type="button" size="sm" variant="ghost" pending={pending} aria-label={t("takeBackOf", { about })} onClick={() => say(null)}>{t("takeBack")}</Button>}
    </div>
  );
}

export function DomainType({ siteId, host, type, corrected }: { siteId: string; host: string; type: SourceType | null; corrected: Corrected }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  return (
    <div className="w-48">
      <Select value={type ?? ""} placeholder={t("untyped")} aria-label={t("typeOf", { host })} options={SOURCE_TYPES.map((value) => ({ value, label: t(`types.${value}`) }))} onValueChange={(value) => value && value !== type && !pending && send(() => also(typeDomainAction(siteId, host, value), corrected, siteId), t("decided"))} />
    </div>
  );
}

export function AddLookalike({ siteId, corrected }: { siteId: string; corrected: Corrected }) {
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
          const result = await settle(() => also(addLookalikeAction(siteId, { kind, value }), corrected, siteId))();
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

export function DropLookalike({ siteId, kind, value, corrected }: { siteId: string; kind: "words" | "host"; value: string; corrected: Corrected }) {
  const t = useTranslations("analysis");
  const { pending, send } = useCorrection();
  return (
    <Button type="button" size="sm" variant="ghost" pending={pending} aria-label={t("lookalikeDropOf", { value })} onClick={() => send(() => also(dropLookalikeAction(siteId, { kind, value }), corrected, siteId), t("lookalikeDropped"), () => document.getElementById("lookalikes")?.focus())}>
      {t("lookalikeDrop")}
    </Button>
  );
}
