"use client";

import { Ellipsis } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { CopyField } from "@/components/copy-field";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { Role } from "@/platform/db/schema";
import { changeRoleAction, deactivateMemberAction, reactivateMemberAction, revokeInviteAction, setTemporaryPasswordAction } from "../actions/team";
import { OwnPasswordDialog } from "./own-password-dialog";

export function MemberActions({ id, name, role, deactivated, hours }: { id: string; name: string; role: Role; deactivated: boolean; /** How long a temporary password works. */ hours: number }) {
  const t = useTranslations("team");
  const [open, setOpen] = useState<"role" | "temporary" | "reactivate" | "deactivate" | null>(null);
  const to: Role = role === "admin" ? "member" : "admin";
  const steps = {
    role: {
      title: t(to === "admin" ? "changeRole.titleAdmin" : "changeRole.titleMember", { name }),
      body: t(to === "admin" ? "changeRole.bodyAdmin" : "changeRole.bodyMember"),
      confirm: t("changeRole.confirm"),
      run: (password: string) => changeRoleAction(id, to, password),
    },
    temporary: {
      title: t("temporaryPassword.title", { name }),
      body: t("temporaryPassword.body", { hours }),
      confirm: t("temporaryPassword.confirm"),
      run: async (password: string) => {
        const made = await setTemporaryPasswordAction(id, password);
        if (!made.ok) return made;
        const result = (
          <div className="grid gap-3" role="status">
            <p className="text-sm text-text-secondary">{t("temporaryPassword.result", { name, hours })}</p>
            <CopyField value={made.password} label={t("temporaryPassword.title", { name })} />
          </div>
        );
        return { ok: true as const, result };
      },
    },
    reactivate: {
      title: t("reactivate.title", { name }),
      body: t("reactivate.body", { role: t(`roles.${role}`).toLowerCase() }),
      confirm: t("reactivate.action"),
      run: (password: string) => reactivateMemberAction(id, role, password),
    },
    deactivate: { title: t("deactivate.title", { name }), body: t("deactivate.body"), confirm: t("deactivate.confirm"), destructive: true, run: (password: string) => deactivateMemberAction(id, password) },
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={t("members.actionsFor", { name })}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {deactivated ? (
            <DropdownMenuItem onSelect={() => setOpen("reactivate")}>{t("reactivate.action")}</DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => setOpen("role")}>{t(to === "admin" ? "changeRole.toAdmin" : "changeRole.toMember")}</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setOpen("temporary")}>{t("temporaryPassword.action")}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setOpen("deactivate")}>
                {t("deactivate.action")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <OwnPasswordDialog step={open && steps[open]} onClose={() => setOpen(null)} />
    </>
  );
}

export function RevokeInviteButton({ id, email }: { id: string; email: string }) {
  const t = useTranslations();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="ghost"
      size="sm"
      pending={pending}
      aria-label={t("team.invites.revokeFor", { email })}
      onClick={() =>
        startTransition(async () => {
          const result = await revokeInviteAction(id);
          toast(result.ok ? { title: t("team.invites.revoked") } : { variant: "error", title: t(`errors.${result.error}`) });
        })
      }
    >
      {t("team.invites.revoke")}
    </Button>
  );
}
