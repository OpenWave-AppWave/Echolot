"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState, useTransition } from "react";
import { EmptyState } from "@/components/empty-state";
import { FormMessage } from "@/components/form-message";
import { Panel } from "@/components/panel";
import { SegmentedControl } from "@/components/segmented-control";
import { Textarea } from "@/components/textarea";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { focusContent, settle } from "@/lib/settle";
import type { Result } from "@/platform/auth/access";
import { type Basket, BASKETS, code, type Demand, type QuestionSource } from "@/platform/db/question-kinds";
import { Confirm } from "@/platform/shell/confirm";
import { approveAction, dropDraftAction, saveDraftAction } from "../actions/questions";
import { names } from "@/lib/phrases";
import { type Broken, brokenRules, type Firm, LONGEST, SHARES } from "../rules";
import { Bank, type BankTopic, type OutTopic } from "./bank";
import { CollectAgain } from "./buttons";
import { useSource } from "./source-line";

export type Row = { questionId: string | null; topicId: string | null; text: string; basket: Basket; service: string | null; source: QuestionSource; sourceText: string; demand: Demand | null };
type Draft = Row & { key: string };
type Props = { siteId: string; set: { id: string; version: number; seen: string | null; rows: Row[]; /** The approved version that stays when this one is dropped. */ before: number | null }; firm: Firm; topics: BankTopic[]; /** Those not on the working list. */ out: OutTopic[]; /** A run is collecting now. */ works: boolean; /** Starts audit zero with what was approved. Null: it is measured already, so approving is all there is. */ startAudit: ((siteId: string) => Promise<Result>) | null; /** What the audit will cost, in words. */ estimate: ReactNode };

const keyed = (rows: Row[]): Draft[] => rows.map((row, i) => ({ ...row, key: row.questionId ?? `new-${i}` }));

/** The draft of the set and the bank it is made of. What a person changes stays here until it is saved as a whole. */
export function Editor({ siteId, set, firm, topics, out, works, startAudit, estimate }: Props) {
  const t = useTranslations();
  const toast = useToast();
  const router = useRouter();
  const sourceOf = useSource();
  const [saved, setSaved] = useState({ seen: set.seen, id: set.id });
  const [rows, setRows] = useState(() => keyed(set.rows));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  /** Where the focus goes after the next change of the list, once: a later redraw must not pull it back. */
  const focus = useRef<string>(undefined);
  /** Rows whose controls were opened. One stays open while it is worked on, even when what was wrong with it is put right. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const [leavingTo, setLeavingTo] = useState<string>();
  const counter = useRef(0);
  const adopt = () => {
    setSaved({ seen: set.seen, id: set.id });
    setRows(keyed(set.rows));
  };
  // It was saved, or another member or a run has changed the set: nothing here would be lost.
  if (!dirty && !pending && (saved.seen !== set.seen || saved.id !== set.id)) adopt();
  useEffect(() => {
    // A closed row has no field: its button takes the focus.
    const id = focus.current;
    const at = id && (document.getElementById(id) ?? document.getElementById(id.replace(/^text-/, "open-")));
    focus.current = undefined;
    if (at) (at.querySelector<HTMLElement>('[aria-checked="true"]') ?? at).focus();
  }, [rows, opened]);
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    // A link of the app does not unload the page.
    const follow = (event: MouseEvent) => {
      const link = (event.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target || link.origin !== location.origin || link.hash || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      event.stopPropagation();
      setLeavingTo(link.pathname + link.search);
    };
    addEventListener("beforeunload", unload);
    document.addEventListener("click", follow, true);
    return () => {
      removeEventListener("beforeunload", unload);
      document.removeEventListener("click", follow, true);
    };
  }, [dirty]);

  const list = BASKETS.flatMap((basket) => rows.filter((row) => row.basket === basket));
  const broken = brokenRules(list, firm);
  const stops = broken.filter((one) => one.stops);
  const notes = broken.filter((one) => !one.stops);
  const change = (next: Draft[], focusOn?: string) => {
    setRows(next);
    setDirty(true);
    setError(undefined);
    focus.current = focusOn;
  };
  const open = (key: string) => setOpened((was) => new Set(was).add(key));
  const edit = (key: string, values: Partial<Row>, focusOn?: string) => {
    open(key);
    change(rows.map((row) => (row.key === key ? { ...row, ...values } : row)), focusOn);
  };
  const add = (row: Row) => {
    const key = `added-${++counter.current}`;
    change([...rows, { ...row, key }], `text-${key}`);
  };
  const remove = (key: string) => {
    const at = list.findIndex((row) => row.key === key);
    const next = list[at + 1] ?? list[at - 1];
    change(rows.filter((row) => row.key !== key), next && `text-${next.key}`);
  };
  /** Gives when the draft was stored, or null with the reason on screen. */
  const save = async (): Promise<{ seen: string | null } | null> => {
    if (!dirty) return saved;
    const result = await settle(saveDraftAction)(siteId, { setId: set.id, seen: saved.seen, questions: list.map(({ questionId, topicId, text, basket, service }) => ({ questionId, topicId: questionId ? null : topicId, text, basket, service })) });
    if (!result.ok) {
      setError(result.error);
      return null;
    }
    setDirty(false);
    return result;
  };
  const approve = (start: Props["startAudit"]) =>
    startTransition(async () => {
      const now = await save();
      if (!now) return;
      const result = await settle(approveAction)(siteId, set.id, now.seen);
      if (!result.ok) return setError(result.error);
      const started = start && (await settle(start)(siteId));
      // The questions are approved either way: the page now shows the next step, where the audit starts.
      if (started && !started.ok) toast({ variant: "error", title: t("auditZero.notStarted", { reason: t(`errors.${started.error}`) }) });
      else toast({ title: t(started ? "auditZero.approvedAndStarted" : "questions.approvedToast") });
      focusContent();
    });
  return (
    <div className="grid min-w-0 gap-10">
      <div className="grid gap-8" data-testid="draft" inert={pending}>
        {BASKETS.map((basket) => {
          const here = list.filter((row) => row.basket === basket);
          const name = t(`questions.baskets.${basket}`);
          return (
            <Panel key={basket} variant="plain" headingLevel={3} title={t("questions.basketCount", { name, count: here.length, ...SHARES[basket] })} description={t(`questions.basketHelp.${basket}`)}>
              {here.length === 0 ? (
                <EmptyState compact headingLevel={3} title={t("questions.basketEmpty")} />
              ) : (
                <ol className="grid">
                  {here.map((row) => {
                    const position = list.indexOf(row) + 1;
                    const number = code(position);
                    const wrong = broken.filter((one) => one.position === position && one.stops);
                    const aside = out.find(({ id }) => id === row.topicId)?.scope;
                    const why = aside && t("questions.asideInDraft", { why: t(`questions.scopes.${aside}`) });
                    const drop = (
                      <Button type="button" size="sm" variant="destructive-ghost" aria-label={t("questions.removeOf", { code: number })} onClick={() => remove(row.key)}>
                        {t("questions.remove")}
                      </Button>
                    );
                    if (row.questionId !== null && !opened.has(row.key) && !wrong.length)
                      return (
                        <li key={row.key} className="grid items-start gap-x-3 gap-y-1 border-b border-border py-3 @2xl:grid-cols-[3rem_minmax(0,1fr)_auto]">
                          <span className="font-mono text-xs leading-5 text-muted-foreground">{number}</span>
                          <div className="grid min-w-0 gap-1">
                            <p className="text-sm [overflow-wrap:anywhere]">{row.text}</p>
                            {why && <p className="text-xs">{why}</p>}
                          </div>
                          <div className="flex gap-1">
                            <Button
                              type="button"
                              id={`open-${row.key}`}
                              size="sm"
                              variant="ghost"
                              aria-label={t("questions.editOf", { code: number })}
                              onClick={() => {
                                focus.current = `text-${row.key}`;
                                open(row.key);
                              }}
                            >
                              {t("questions.edit")}
                            </Button>
                            {drop}
                          </div>
                        </li>
                      );
                    return (
                      <li key={row.key} className="grid gap-3 border-b border-border py-4">
                        <Textarea
                          id={`text-${row.key}`}
                          label={t("questions.textOf", { code: number })}
                          help={[sourceOf(row), why].filter(Boolean).join(" ")}
                          error={wrong.map((one) => t(`questions.rules.${one.rule}`, said(one))).join(" ") || undefined}
                          rows={2}
                          value={row.text}
                          onChange={(event) => edit(row.key, { text: event.target.value.replace(/\n/g, " ") })}
                          className="min-h-14"
                        />
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                          <div id={`basket-${row.key}`} className="max-w-full min-w-0">
                            <SegmentedControl label={t("questions.kindOf", { code: number })} items={BASKETS.map((value) => ({ value, label: t(`questions.baskets.${value}`) }))} value={row.basket} onValueChange={(value) => edit(row.key, { basket: value as Basket }, `basket-${row.key}`)} />
                          </div>
                          <div className="w-52 max-w-full">
                            <Select aria-label={t("questions.serviceOf", { code: number })} value={row.service ?? ""} options={[{ value: "", label: t("questions.noService") }, ...firm.services.map((value) => ({ value, label: value }))]} onValueChange={(value) => edit(row.key, { service: value || null })} />
                          </div>
                          {drop}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              <div className="pt-4">
                <Button type="button" size="sm" variant="secondary" aria-label={t("questions.addTo", { name })} onClick={() => add({ questionId: null, topicId: null, text: "", basket, service: null, source: "team", sourceText: "", demand: null })}>
                  {t("questions.add")}
                </Button>
              </div>
            </Panel>
          );
        })}
      </div>
      <Panel title={t("questions.approval")} description={t("questions.approveHelp")}>
        <div className="grid gap-4">
          <p role="status" className="text-sm">
            {stops.length > 0 ? t("questions.toFix", { count: stops.length }) : t("questions.ready")} {dirty && t("questions.unsaved")}
          </p>
          {stops.length > 0 && rules(stops)}
          {notes.length > 0 && (
            <div className="grid gap-1">
              <h3 className="text-sm font-medium">{t("questions.good")}</h3>
              {rules(notes)}
            </div>
          )}
          <FormMessage error={error && t(`errors.${error}`)} />
          <div className="flex flex-wrap gap-3">
            {startAudit && (
              <Confirm
                trigger={
                  <Button type="button" disabled={stops.length > 0} pending={pending}>
                    {t("auditZero.approveAndStart")}
                  </Button>
                }
                question={t("auditZero.question")}
                body={<>{t("auditZero.body")}{estimate}</>}
                yes={t("auditZero.approveAndStart")}
                onYes={() => approve(startAudit)}
              />
            )}
            <Button type="button" variant={startAudit ? "secondary" : "default"} disabled={stops.length > 0 || (!!startAudit && pending)} pending={!startAudit && pending} onClick={() => approve(null)}>
              {t(startAudit ? "auditZero.onlyApprove" : "questions.approve")}
            </Button>
            {dirty && (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={pending || rows.some(({ text }) => !text.trim() || text.length > LONGEST)}
                  onClick={() =>
                    startTransition(async () => {
                      if (!(await save())) return;
                      toast({ title: t("questions.saved") });
                      focusContent();
                    })
                  }
                >
                  {t("questions.save")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => {
                    adopt();
                    setDirty(false);
                    setError(undefined);
                    focusContent();
                  }}
                >
                  {t("questions.undo")}
                </Button>
              </>
            )}
            {set.before !== null && !dirty && (
              <Confirm
                trigger={
                  <Button type="button" variant="ghost" disabled={pending}>
                    {t("questions.drop", { version: set.version })}
                  </Button>
                }
                question={t("questions.dropQuestion", { version: set.version })}
                body={t("questions.dropBody", { before: set.before })}
                yes={t("questions.drop", { version: set.version })}
                onYes={() =>
                  startTransition(async () => {
                    const result = await settle(dropDraftAction)(siteId, set.id, saved.seen);
                    if (!result.ok) return setError(result.error);
                    toast({ title: t("questions.dropped") });
                    focusContent();
                  })
                }
              />
            )}
          </div>
          {/* Said under the buttons too: what comes after the press is paid for. */}
          {startAudit && <div className="text-sm text-text-secondary">{estimate}</div>}
        </div>
      </Panel>
      <div className="contents" inert={pending}>
        <Bank siteId={siteId} topics={topics} out={out} used={new Set(rows.flatMap(({ topicId }) => topicId ?? []))} onUse={(one) => add({ questionId: null, topicId: one.id, text: one.question.slice(0, LONGEST), basket: names(one.question, firm.brands) ? "brand" : "informational", service: one.service && firm.services.includes(one.service) ? one.service : null, source: one.source, sourceText: one.source === "customer" ? one.question : one.sourceText, demand: one.demand })} />
      </div>
      {/* A new proposal would take the place of what is not saved yet. */}
      {!works && !dirty && <CollectAgain siteId={siteId} effect={t(`questions.again.${set.seen ? "keep" : "replace"}`)} />}
      <Confirm open={leavingTo !== undefined} onOpenChange={(open) => !open && setLeavingTo(undefined)} question={t("questions.leaveQuestion")} body={t("questions.leaveBody")} yes={t("questions.leave")} onYes={() => router.push(leavingTo!)} />
    </div>
  );

  function said({ position, basket, count = 0, what = "" }: Broken) {
    return { code: position ? code(position) : "", count, what, name: basket ? t(`questions.baskets.${basket}`) : "", ...(basket ? SHARES[basket] : { least: 0, most: 0 }) };
  }
  function rules(listed: Broken[]) {
    return (
      <ul className="grid gap-1 text-sm">
        {listed.map((one, i) => (
          <li key={i} className="[overflow-wrap:anywhere]">
            {t(`questions.rules.${one.rule}`, said(one))}
          </li>
        ))}
      </ul>
    );
  }
}
