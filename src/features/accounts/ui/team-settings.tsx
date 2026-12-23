import { getFormatter, getTranslations } from "next-intl/server";
import { BlobAvatar } from "@/components/blob-avatar";
import { Panel } from "@/components/panel";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TEMPORARY_HOURS } from "@/platform/auth/access";
import { withoutQueryValues } from "@/platform/db/client";
import type { Role } from "@/platform/db/schema";
import { smtpConfigured } from "@/platform/providers/mail/system-mail";
import { accountEvents, openInvites, teamMembers } from "../team";
import { InviteForm } from "./invite-form";
import { MemberActions, RevokeInviteButton } from "./member-actions";

const whenFormat = async () => {
  const format = await getFormatter();
  return (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "short" });
};

export async function TeamSettings({ viewer }: { viewer: { id: string; role: Role } }) {
  const [members, t] = await Promise.all([withoutQueryValues(teamMembers()), getTranslations("team")]);
  const admin = viewer.role === "admin";
  const active = members.filter((m) => !m.deactivatedAt);
  const closed = members.filter((m) => m.deactivatedAt);
  return (
    <>
      {admin && <InvitePanel />}
      <Panel title={t("members.title")} description={admin ? undefined : t("readOnly")}>
        <Members members={active} viewer={viewer} />
      </Panel>
      {admin && <OpenInvites />}
      {closed.length > 0 && (
        <Panel title={t("members.deactivatedTitle", { count: closed.length })}>
          <Members members={closed} viewer={viewer} />
        </Panel>
      )}
      {admin && <History />}
    </>
  );
}

async function InvitePanel() {
  const [t, canEmail] = await Promise.all([getTranslations("team.invite"), smtpConfigured()]);
  return (
    <Panel title={t("title")} description={t(canEmail ? "helpMail" : "help")}>
      <InviteForm canEmail={canEmail} />
    </Panel>
  );
}

async function Members({ members, viewer }: { members: Awaited<ReturnType<typeof teamMembers>>; viewer: { id: string; role: Role } }) {
  const [t, when] = await Promise.all([getTranslations(), whenFormat()]);
  const admin = viewer.role === "admin";
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("team.members.name")}</TableHead>
          <TableHead className="hidden @md:table-cell">{t("team.role")}</TableHead>
          <TableHead className="hidden @lg:table-cell">{t("team.members.status")}</TableHead>
          <TableHead className="hidden @2xl:table-cell">{t("team.members.lastSignIn")}</TableHead>
          {admin && (
            <TableHead className="w-12">
              <span className="sr-only">{t("team.members.actions")}</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {members.map((member) => (
          <TableRow key={member.id}>
            <TableCell>
              <div className="flex max-w-[calc(100cqw-5rem)] min-w-0 items-center gap-3 @md:max-w-64">
                <BlobAvatar seed={member.email} label={member.name} />
                <div className="min-w-0">
                  <div className="truncate font-medium">
                    {member.name}
                    {member.id === viewer.id && <span className="ml-2 text-xs text-muted-foreground">({t("common.you")})</span>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{member.email}</div>
                  <div className="text-xs text-text-secondary @md:hidden">{t(`team.roles.${member.role}`)}</div>
                  {admin && member.needsPassword && !member.deactivatedAt && <div className="text-xs whitespace-normal text-warning">{t("team.members.needsPassword")}</div>}
                </div>
              </div>
            </TableCell>
            <TableCell className="hidden @md:table-cell">{t(`team.roles.${member.role}`)}</TableCell>
            <TableCell className="hidden @lg:table-cell">
              {member.deactivatedAt ? <Badge variant="neutral">{t("team.members.deactivated")}</Badge> : <Badge variant="success">{t("team.members.active")}</Badge>}
            </TableCell>
            <TableCell className="hidden text-text-secondary @2xl:table-cell">{member.lastSignInAt ? when(member.lastSignInAt) : t("common.never")}</TableCell>
            {admin && <TableCell>{member.id !== viewer.id && <MemberActions id={member.id} name={member.name} role={member.role} deactivated={Boolean(member.deactivatedAt)} hours={TEMPORARY_HOURS} />}</TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

async function OpenInvites() {
  const [invites, t, when] = await Promise.all([withoutQueryValues(openInvites()), getTranslations("team"), whenFormat()]);
  return (
    <Panel title={t("invites.title")}>
      {invites.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("invites.empty")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("invites.email")}</TableHead>
              <TableHead>{t("role")}</TableHead>
              <TableHead>{t("invites.createdBy")}</TableHead>
              <TableHead>{t("invites.expires")}</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">{t("members.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invites.map((invite) => (
              <TableRow key={invite.id}>
                <TableCell className="font-medium">{invite.email}</TableCell>
                <TableCell>{t(`roles.${invite.role}`)}</TableCell>
                <TableCell className="text-text-secondary">{invite.createdBy}</TableCell>
                <TableCell className="text-text-secondary">{when(invite.expiresAt)}</TableCell>
                <TableCell>
                  <RevokeInviteButton id={invite.id} email={invite.email} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}

const isRole = (value: string | null): value is Role => value === "admin" || value === "member";

async function History() {
  const [events, t, when] = await Promise.all([withoutQueryValues(accountEvents()), getTranslations("team"), whenFormat()]);
  return (
    <Panel title={t("events.title")} description={t("events.help")}>
      {events.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("events.empty")}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("events.event")}</TableHead>
              <TableHead>{t("events.target")}</TableHead>
              <TableHead>{t("events.actor")}</TableHead>
              <TableHead>{t("events.when")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {events.map((event) => (
              <TableRow key={event.id}>
                <TableCell>
                  {t(`events.types.${event.type}`)}
                  {isRole(event.detail) && <div className="text-xs text-muted-foreground">{t(`roles.${event.detail}`)}</div>}
                </TableCell>
                <TableCell className="text-text-secondary">
                  {event.target ?? event.email ?? event.detail}
                  {event.targetEmail && <div className="text-xs text-muted-foreground">{event.targetEmail}</div>}
                  {event.type === "accounts_to_check" && <div className="max-w-80 whitespace-normal">{event.detail}</div>}
                </TableCell>
                <TableCell className="text-text-secondary">{event.actor ?? t(event.type === "password_reset_requested" ? "events.system" : "events.cli")}</TableCell>
                <TableCell className="text-text-secondary">{when(event.createdAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}
