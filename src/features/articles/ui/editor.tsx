"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Field } from "@/components/field";
import { Textarea } from "@/components/textarea";
import { Button } from "@/components/ui/button";
import { Confirm } from "@/platform/shell/confirm";
import type { Finding } from "../check";
import type { ArticleActions } from "./kinds";
import { Preview } from "./preview";
import { useAct } from "./use-act";

type Saved = { version: number; title: string; description: string; author: string; body: string };
const OPINIONS = ["no_source", "says_more", "about_other", "puts_us_first"];

/** Leads to a sentence in the text. Marks stand in the text and not in the sentence, so its longest plain piece is looked for. */
function goTo(about: string, fields: readonly string[]) {
  const pieces = [about, ...about.split(/[.,:;()]/)].map((one) => one.trim()).filter((one) => one.length > 3).sort((a, b) => b.length - a.length);
  for (const piece of pieces) for (const id of fields) {
    const field = document.getElementById(id) as HTMLTextAreaElement | HTMLInputElement | null;
    const at = field?.value.indexOf(piece) ?? -1;
    if (at < 0) continue;
    field!.focus();
    field!.setSelectionRange(at, at + piece.length);
    // A field does not scroll to what is chosen in it by itself.
    if (field instanceof HTMLTextAreaElement) field.scrollTop = Math.max(0, (at / field.value.length) * field.scrollHeight - field.clientHeight / 2);
    return;
  }
  document.getElementById("article-body")?.focus();
}

/** The text to correct, what stands in its way, and the one next step. */
export function Editor({ siteId, id, saved, findings, isRead, isApproved, works, isBeforeZero, lang, actions }: { siteId: string; id: string; saved: Saved; findings: Finding[]; isRead: boolean; isApproved: boolean; works: boolean; isBeforeZero: boolean; lang: string | undefined; actions: Pick<ArticleActions, "saveText" | "work" | "vouch" | "approve"> }) {
  const t = useTranslations("articles");
  const [text, setText] = useState(saved);
  /** What the typed text is held against: the last version this form has seen. */
  const [base, setBase] = useState(saved);
  const [isShown, setIsShown] = useState(false);
  const [pending, act] = useAct();
  const [vouching, vouch] = useAct();
  // Apart, so that a text can be saved while the check of the one before still ends.
  const [starting, start] = useAct();
  const isChanged = (["title", "description", "author", "body"] as const).some((name) => text[name] !== base[name]);
  // A new version from the worker or from somebody else is taken only while nothing is typed: a save over it is refused.
  if (saved.version !== base.version && saved.version > text.version && !isChanged) {
    setBase(saved);
    setText(saved);
  }
  useEffect(() => {
    if (!isChanged) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [isChanged]);
  const set = (name: keyof Saved) => (event: { target: { value: string } }) => setText((now) => ({ ...now, [name]: event.target.value }));
  const save = async () => {
    const result = await actions.saveText(siteId, id, text);
    const mine = { ...text, version: text.version + 1 };
    if (result.ok) {
      setBase(mine);
      setText((now) => ({ ...now, version: mine.version }));
    }
    return result;
  };
  const isReady = isRead && !findings.length && !isChanged;
  const step = isApproved && !isChanged ? null : isChanged ? "save" : !isRead ? "read" : findings.length ? "fix" : !saved.author ? "author" : isBeforeZero ? "zero" : "approve";
  return (
    <div className="grid min-w-0 gap-8">
      {step && (
        <section className="grid justify-items-start gap-3" data-testid="article-step">
          <p className="max-w-[56ch]" role="status">{works ? t("steps.works") : t(`steps.${step}`, { count: findings.length })}</p>
          {step === "read" && <Button type="button" pending={starting || works} onClick={() => start(() => actions.work(siteId, id, "read"), t("steps.readStarted"))}>{t("steps.readButton")}</Button>}
          {step === "approve" && <Confirm trigger={<Button type="button" pending={pending}>{t("steps.approveButton")}</Button>} question={t("steps.approveAsk")} body={t("steps.approveBody")} yes={t("steps.approveButton")} onYes={() => act(() => actions.approve(siteId, id, text.version), t("steps.approved"))} />}
        </section>
      )}
      {!isChanged && findings.length > 0 && (
        <section className="grid gap-2" data-testid="article-findings">
          <h2 className="text-base font-medium">{t("findings.title")}</h2>
          <ul className="grid">
            {findings.map((one, i) => (
              <li key={i} className="grid justify-items-start gap-1.5 border-t border-border py-3 text-sm">
                <span>{t(`findings.${one.code}`, { numbers: one.numbers?.join(", ") ?? "" })}</span>
                <q lang={lang} className="max-w-[68ch] text-text-secondary [overflow-wrap:anywhere]">{one.about}</q>
                <span className="flex flex-wrap gap-2">
                  {!one.code.startsWith("source_") && <Button type="button" size="sm" variant="secondary" onClick={() => { setIsShown(false); setTimeout(() => goTo(one.about, ["article-body", "article-title", "article-description"])); }}>{t("findings.go")}<span className="sr-only">: {one.about}</span></Button>}
                  {OPINIONS.includes(one.code) && <Button type="button" size="sm" variant="ghost" pending={vouching} onClick={() => vouch(() => actions.vouch(siteId, id, one.about), t("findings.vouched"))}>{t("findings.vouch")}<span className="sr-only">: {one.about}</span></Button>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <form method="post" noValidate className="grid min-w-0 gap-5" onSubmit={(event) => { event.preventDefault(); act(save, t("editor.saved")); }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-medium">{t("editor.title")}</h2>
          <Button type="button" size="sm" variant="secondary" aria-pressed={isShown} onClick={() => setIsShown(!isShown)}>{t("editor.preview")}</Button>
        </div>
        {isShown ? <Preview title={text.title} body={text.body} lang={lang} /> : (
          <>
            <Field id="article-title" maxLength={200} lang={lang} label={t("editor.name")} value={text.title} onChange={set("title")} />
            <Textarea id="article-body" rows={22} maxLength={60_000} lang={lang} label={t("editor.body")} help={t("editor.bodyHelp")} className="font-mono text-sm leading-6" value={text.body} onChange={set("body")} />
            <Textarea id="article-description" rows={2} maxLength={400} lang={lang} label={t("editor.description")} value={text.description} onChange={set("description")} />
            <Field id="article-author" maxLength={120} autoComplete="off" label={t("editor.author")} help={t("editor.authorHelp")} value={text.author} onChange={set("author")} />
          </>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant={isChanged ? "default" : "secondary"} disabled={!isChanged} pending={isChanged && pending}>{t("editor.save")}</Button>
          {isReady && isApproved && <span className="text-sm text-text-secondary">{t("editor.changeAgain")}</span>}
        </div>
      </form>
    </div>
  );
}
