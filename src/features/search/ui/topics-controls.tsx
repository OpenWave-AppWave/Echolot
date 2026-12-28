"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Field } from "@/components/field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { focusContent, focusIfLost, settle } from "@/lib/settle";
import type { Result } from "@/platform/auth/access";
import { SKIP_REASONS } from "@/platform/db/question-kinds";
import type { Purpose } from "@/platform/db/schema";
import { findTopicsAction, moveGroupAction, restoreGroupAction, skipGroupAction } from "../actions/groups";
import { followAction } from "../actions/phrases";

/** Runs an action, says how it ended and gives the keyboard back when the button is gone. */
function useAct() {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const act = (work: () => Promise<Result>, done?: string) =>
    startTransition(async () => {
      const result = await settle(work)();
      if (!result.ok) return toast({ variant: "error", title: t(`errors.${result.error}`) });
      if (done) toast({ title: done });
      focusIfLost();
    });
  return { act, pending, t };
}

export function FindTopics({ siteId, label, primary = false }: { siteId: string; label: string; primary?: boolean }) {
  const { act, pending } = useAct();
  return (
    <Button
      type="button"
      variant={primary ? undefined : "secondary"}
      pending={pending}
      onClick={() =>
        act(async () => {
          const result = await findTopicsAction(siteId);
          // The button goes away while the list is made.
          if (result.ok) focusContent();
          return result;
        })
      }
    >
      {label}
    </Button>
  );
}

/** One topic that a member types. `about`: what it costs, in words. */
export function CheckTopic({ siteId, about }: { siteId: string; about: string }) {
  const { act, pending, t } = useAct();
  return (
    <form
      noValidate
      className="grid max-w-md justify-items-start gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = `${new FormData(event.currentTarget).get("topic") ?? ""}`;
        act(async () => {
          const result = await findTopicsAction(siteId, typed);
          if (result.ok) focusContent();
          return result;
        });
      }}
    >
      <div className="w-full"><Field id="topic" name="topic" label={t("newTopics.typed.label")} help={about} maxLength={80} autoComplete="off" /></div>
      <Button type="submit" variant="secondary" pending={pending}>{t("newTopics.typed.check")}</Button>
    </form>
  );
}

export function ChooseGroup({ siteId, head, choose }: { siteId: string; head: string; choose: (siteId: string, head: string) => Promise<Result> }) {
  const { act, pending, t } = useAct();
  return <Button type="button" pending={pending} onClick={() => act(() => choose(siteId, head), t("newTopics.chosen"))}>{t("newTopics.choose")}</Button>;
}
export function FollowPhrase({ siteId, id, purpose, primary = false }: { siteId: string; id: string; purpose: Purpose; primary?: boolean }) {
  const { act, pending, t } = useAct();
  return <Button type="button" variant={primary ? undefined : "secondary"} pending={pending} onClick={() => act(() => followAction(siteId, [{ id, purpose }]), t("newTopics.followed"))}>{t("newTopics.follow")}</Button>;
}
export function RestoreGroup({ siteId, head }: { siteId: string; head: string }) {
  const { act, pending, t } = useAct();
  return <Button type="button" pending={pending} onClick={() => act(() => restoreGroupAction(siteId, head), t("newTopics.restored"))}>{t("newTopics.restore")}</Button>;
}

export function SkipGroup({ siteId, head }: { siteId: string; head: string }) {
  const { act, pending, t } = useAct();
  const [reason, setReason] = useState<string>(SKIP_REASONS[0]);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="grid min-w-48 gap-1.5">
        <Label htmlFor="skip-reason">{t("newTopics.why")}</Label>
        <Select id="skip-reason" value={reason} onValueChange={setReason} options={SKIP_REASONS.map((value) => ({ value, label: t(`newTopics.reasons.${value}`) }))} />
      </div>
      <Button type="button" variant="secondary" pending={pending} onClick={() => act(() => skipGroupAction(siteId, head, reason), t("newTopics.skippedNow"))}>{t("newTopics.skip")}</Button>
    </div>
  );
}

export function MoveGroup({ siteId, head, topicId, topics }: { siteId: string; head: string; topicId: string | null; topics: { id: string; question: string }[] }) {
  const { act, pending, t } = useAct();
  const [value, setValue] = useState(topicId ?? "");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Combobox className="w-full max-w-sm min-w-0" aria-label={t("positions.topic.label")} placeholder={t("positions.topic.pick")} value={value} onValueChange={setValue} options={topics.map((one) => ({ value: one.id, label: one.question }))} />
      <Button type="button" variant="secondary" pending={pending} onClick={() => act(() => moveGroupAction(siteId, head, value), t("newTopics.moved"))}>{t("positions.topic.save")}</Button>
    </div>
  );
}
