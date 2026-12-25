"use client";

import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import type { Result } from "@/platform/auth/access";
import { reasonText } from "@/platform/providers/reasons";
import { revokeInviteAction } from "../actions/team";
import { endSessionAction } from "../actions/account";
import { retryJobAction } from "../actions/instance";
import { resumeToolAction, type MeteredTool } from "../actions/tools";
import { focusContent, settle } from "@/lib/settle";

/** A step on one row that needs no question first; the row goes away with it. `name`: the whole sentence for screen readers. */
function RowButton({ label, name, done, variant = "ghost", run }: { label: string; name: string; done: string; variant?: "ghost" | "secondary"; run: () => Promise<Result | { ok: false; error: string; detail: string }> }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant={variant}
      size="sm"
      pending={pending}
      aria-label={name}
      onClick={() =>
        startTransition(async () => {
          const result = await settle(run)();
          toast(result.ok ? { title: done } : { variant: "error", title: "detail" in result ? t("tools.notResumed", { reason: reasonText(t, result.detail) }) : t(`errors.${result.error}`) });
          if (result.ok) focusContent();
        })
      }
    >
      {label}
    </Button>
  );
}

export function RevokeInviteButton({ id, email }: { id: string; email: string }) {
  const t = useTranslations("team.invites");
  return <RowButton label={t("revoke")} name={t("revokeFor", { email })} done={t("revoked")} run={() => revokeInviteAction(id)} />;
}

export function EndSessionButton({ id, device }: { id: string; device: string }) {
  const t = useTranslations("settings.account.sessions");
  return <RowButton label={t("end")} name={t("endFor", { device })} done={t("ended")} run={() => endSessionAction(id)} />;
}

export function RetryButton({ job }: { job: { queue: string; id: string; failedAt: string } }) {
  const t = useTranslations("instance.failed");
  return <RowButton variant="secondary" label={t("retry")} name={t("retryFor", { job: job.queue })} done={t("retried")} run={() => retryJobAction(job)} />;
}

export function ResumeToolButton({ tool, code }: { tool: MeteredTool; code: string }) {
  const t = useTranslations("tools");
  return <RowButton variant="secondary" label={t("resume")} name={t("resumeFor", { name: t(`${tool}.name`) })} done={t("resumed")} run={() => resumeToolAction(tool, code)} />;
}
