"use client";

import { useTranslations } from "next-intl";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormMessage } from "@/components/form-message";
import { Panel } from "@/components/panel";
import { SegmentedControl } from "@/components/segmented-control";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { settle } from "@/lib/settle";
import { type Demand, type QuestionSource, type SET_ASIDE_SCOPES, type Subject, SUBJECTS } from "@/platform/db/question-kinds";
import { pasteAction, subjectAction } from "../actions/questions";
import { Keep } from "./buttons";
import { Fold } from "./fold";
import { Sourced } from "./source-line";

export type BankTopic = { id: string; question: string; subject: Subject; service: string | null; source: QuestionSource; sourceText: string; demand: Demand | null };
/** One that is not on the working list, with why it was set aside. Null: nothing has sorted it yet. */
export type OutTopic = BankTopic & { scope: (typeof SET_ASIDE_SCOPES)[number] | null };
const LISTS = ["working", "aside", "unsorted"] as const;
const AT_ONCE = 20;

/** The working list of questions, and on demand those that are not on it. Without `onUse` there is no draft to add one to. `isAlone`: it is what the page shows, so it is not folded. */
export function Bank({ siteId, language, topics, out, used, onUse, isAlone }: { siteId: string; language: string; topics: BankTopic[]; out: OutTopic[]; used: Set<string>; onUse?: (topic: BankTopic) => void; isAlone?: boolean }) {
  const t = useTranslations("questions");
  const [shown, setShown] = useState(AT_ONCE);
  const [chosen, choose] = useState<(typeof LISTS)[number]>("working");
  const list = out.length ? chosen : "working";
  const others = { aside: out.filter(({ scope }) => scope), unsorted: out.filter(({ scope }) => !scope) };
  const listed = list === "working" ? topics : others[list];
  useEffect(() => {
    // The button moves away or is gone: the keyboard goes on from the first question it brought.
    if (shown > AT_ONCE) document.getElementById(`bank-${shown - AT_ONCE}`)?.focus();
  }, [shown]);
  const content = (
    <>
      <div className="min-w-0">
        <p className="pb-2 text-xs text-muted-foreground">{t(`listHelp.${list}`)}</p>
        {out.length > 0 && (
          <div className="pb-2">
            <SegmentedControl
              label={t("lists.label")}
              value={list}
              // Not the control's own `count`: its muted figure has too little contrast from two digits on.
              items={LISTS.map((value) => ({ value, label: t("basketTotal", { name: t(`lists.${value}`), count: value === "working" ? topics.length : others[value].length }) }))}
              onValueChange={(value) => {
                choose(value as (typeof LISTS)[number]);
                setShown(AT_ONCE);
              }}
            />
          </div>
        )}
        {list !== "working" ? (
          <Out siteId={siteId} language={language} topics={others[list].slice(0, shown)} />
        ) : topics.length === 0 ? (
          <EmptyState compact headingLevel={3} title={t("bankEmpty")} description={t("bankEmptyHelp")} />
        ) : (
          <ul className="grid" data-testid="bank">
            {topics.slice(0, shown).map((one, i) => (
              <li key={one.id} id={`bank-${i}`} tabIndex={-1} className="grid gap-3 border-b border-border py-3 focus-visible:outline-offset-2 @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:items-center">
                <Sourced text={one.question} language={language} from={one} />
                <div className="flex flex-wrap items-center gap-3">
                  {used.has(one.id) ? (
                    <span className="text-sm text-text-secondary">{t("used")}</span>
                  ) : (
                    onUse && (
                      <Button type="button" size="sm" variant="secondary" aria-label={t("useOf", { question: one.question })} onClick={() => onUse(one)}>
                        {t("use")}
                      </Button>
                    )
                  )}
                  <SubjectOf siteId={siteId} topic={one} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {listed.length > shown && (
          <div className="pt-4">
            <Button type="button" size="sm" variant="secondary" onClick={() => setShown(shown + AT_ONCE)}>
              {t("bankMore", { count: listed.length - shown })}
            </Button>
          </div>
        )}
      </div>
      <Paste siteId={siteId} />
    </>
  );
  return isAlone ? <div className="grid min-w-0 gap-6">{content}</div> : <Fold title={t("bank", { count: topics.length })}>{content}</Fold>;
}

function Out({ siteId, language, topics }: { siteId: string; language: string; topics: OutTopic[] }) {
  const t = useTranslations("questions");
  if (!topics.length) return <p className="py-3 text-sm text-text-secondary">{t("lists.none")}</p>;
  return (
    <ul className="grid" data-testid="bank-out">
      {topics.map((one, i) => (
        <li key={one.id} id={`bank-${i}`} tabIndex={-1} className="grid gap-3 border-b border-border py-3 focus-visible:outline-offset-2 @2xl:grid-cols-[minmax(0,1fr)_auto] @2xl:items-center">
          <Sourced text={one.question} language={language} from={one} />
          <div className="flex flex-wrap items-center gap-3">
            {one.scope && <span className="text-sm text-text-secondary">{t(`scopes.${one.scope}`)}</span>}
            <Keep siteId={siteId} topicId={one.id} label={t(one.scope ? "bringBack" : "addToList")} name={t(one.scope ? "bringBackOf" : "addToListOf", { question: one.question })} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function SubjectOf({ siteId, topic }: { siteId: string; topic: BankTopic }) {
  const t = useTranslations();
  const toast = useToast();
  const [subject, choose] = useOptimistic(topic.subject);
  const [, startTransition] = useTransition();
  return (
    <div className="w-36">
      <Select
        aria-label={t("questions.subjectOf", { question: topic.question })}
        value={subject}
        options={SUBJECTS.map((value) => ({ value, label: t(`questions.subjects.${value}`) }))}
        onValueChange={(value) =>
          startTransition(async () => {
            choose(value as Subject);
            const result = await settle(subjectAction)(siteId, topic.id, value);
            if (!result.ok) toast({ variant: "error", title: t(`errors.${result.error}`) });
          })
        }
      />
    </div>
  );
}

function Paste({ siteId }: { siteId: string }) {
  const t = useTranslations();
  const [text, setText] = useState("");
  const [told, setTold] = useState<{ added: number; known: number; refused: { why: "personal" | "too_long" }[] }>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <Panel title={t("questions.paste")}>
      <form
        method="post"
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            const result = await settle(pasteAction)(siteId, text);
            setError(result.ok ? undefined : result.error);
            if (!result.ok) return;
            setTold(result);
            // The refused lines stay, to be corrected.
            const lines = text.split("\n");
            setText(result.refused.map(({ line }) => lines[line - 1]).join("\n"));
          });
        }}
      >
        <Textarea
          id="customer-questions"
          label={t("questions.pasteLabel")}
          help={t("questions.pasteHelp")}
          rows={5}
          readOnly={pending}
          value={text}
          onChange={(event) => setText(event.target.value)}
          error={told?.refused.map(({ why }, i) => t(`questions.refused.${why}`, { line: i + 1 })).join(" ") || undefined}
        />
        <p role="status" className="text-sm empty:hidden">
          {told && t("questions.pasted", { added: told.added, known: told.known })}
        </p>
        <FormMessage error={error && t(`errors.${error}`)} />
        <div>
          <Button type="submit" variant="secondary" pending={pending} disabled={!text.trim()}>
            {t("questions.pasteButton")}
          </Button>
        </div>
      </form>
    </Panel>
  );
}
