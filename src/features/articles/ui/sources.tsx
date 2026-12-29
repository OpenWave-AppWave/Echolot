"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { Field } from "@/components/field";
import { Textarea } from "@/components/textarea";
import { Button } from "@/components/ui/button";
import type { ArticleActions } from "./kinds";
import { useAct } from "./use-act";

type Source = { id: string; url: string; quote: string; state: "waiting" | "found" | "missing" | "unread" };

/** Pages outside the website whose sentences the text may use. */
export function Sources({ siteId, id, sources, actions }: { siteId: string; id: string; sources: Source[]; actions: Pick<ArticleActions, "addSource" | "dropSource"> }) {
  const t = useTranslations("articles.sources");
  const form = useRef<HTMLFormElement>(null);
  const [pending, act] = useAct();
  const [dropping, drop] = useAct();
  return (
    <div className="grid max-w-2xl gap-5">
      <p className="text-sm text-text-secondary">{t("help")}</p>
      {sources.length > 0 && (
        <ul className="grid">
          {sources.map((one) => (
            <li key={one.id} className="grid gap-1 border-t border-border py-3 text-sm [overflow-wrap:anywhere]">
              <a href={one.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-4">{one.url}</a>
              <q className="text-text-secondary">{one.quote}</q>
              <span className="flex flex-wrap items-center gap-3"><span className={one.state === "missing" ? "text-destructive" : undefined}>{t(`states.${one.state}`)}</span>
                <Button type="button" variant="ghost" size="sm" pending={dropping} aria-label={t("dropNamed", { url: one.url })} onClick={() => drop(() => actions.dropSource(siteId, id, one.id))}>{t("drop")}</Button></span>
            </li>
          ))}
        </ul>
      )}
      <form ref={form} method="post" className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        act(() => actions.addSource(siteId, id, { url: `${data.get("url")}`, quote: `${data.get("quote")}` }), t("added"), () => form.current?.reset());
      }}>
        <Field id="source-url" name="url" type="url" inputMode="url" autoComplete="off" required maxLength={2048} label={t("url")} />
        <Textarea id="source-quote" name="quote" rows={2} required minLength={10} maxLength={1000} label={t("quote")} help={t("quoteHelp")} />
        <div><Button type="submit" variant="secondary" pending={pending}>{t("add")}</Button></div>
      </form>
    </div>
  );
}
