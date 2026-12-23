import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { Panel } from "@/components/panel";
import { ThemeToggle } from "@/components/theme-toggle";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SignedIn } from "@/platform/auth/access";
import { withoutQueryValues } from "@/platform/db/client";
import { smtpStatus } from "../mail-server";
import { sessionsOf } from "../members";
import { describeUserAgent } from "../user-agent";
import { PasswordForm, ProfileForm } from "./account-forms";
import { MotionSwitch } from "./motion-switch";
import { EndSessionButton } from "./row-button";

export async function AccountSettings({ by, name, email, reduceMotion }: { by: SignedIn; name: string; email: string; reduceMotion: boolean }) {
  const [t, theme, format, sessions, mail] = await Promise.all([getTranslations("settings.account"), getTranslations("theme"), getFormatter(), withoutQueryValues(sessionsOf(by.id)), smtpStatus()]);
  const day = (date: Date) => format.dateTime(date, { dateStyle: "medium" });
  return (
    <>
      <Panel title={t("profile")}>
        <ProfileForm name={name} email={email} />
      </Panel>
      <Panel title={t("appearance")}>
        <div className="grid gap-4">
          <div className="grid justify-items-start gap-1.5">
            <LocaleSwitcher withLabel />
            <p className="text-xs text-muted-foreground">{t("languageHelp")}</p>
          </div>
          <div className="grid justify-items-start gap-1.5">
            <div className="flex items-center gap-2 text-sm font-medium">
              <span aria-hidden>{theme("label")}</span>
              <ThemeToggle align="start" />
            </div>
            <p className="text-xs text-muted-foreground">{t("themeHelp")}</p>
          </div>
          <MotionSwitch reduced={reduceMotion} />
        </div>
      </Panel>
      <Panel title={t("passwordTitle")}>
        <div className="grid gap-4">
          <PasswordForm />
          {/* The mail server this admin answers for stopped with the old password. */}
          {mail && !mail.trusted && mail.updatedById === by.id && (
            <p role="status" className="text-sm">
              {t.rich("mailWaits", { link: (chunks) => <Link href="/settings/instance" className="font-medium underline underline-offset-4">{chunks}</Link> })}
            </p>
          )}
        </div>
      </Panel>
      <Panel title={t("sessions.title")} description={t("sessions.help")}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("sessions.device")}</TableHead>
              <TableHead className="hidden @md:table-cell">{t("sessions.since")}</TableHead>
              <TableHead>{t("sessions.used")}</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">{t("sessions.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sessions.map((s) => {
              const agent = describeUserAgent(s.userAgent);
              const device = agent ? t("sessions.on", agent) : t("sessions.unknown");
              return (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">
                    {device}
                    {s.id === by.sessionId && <div className="text-xs font-normal text-muted-foreground">{t("sessions.this")}</div>}
                  </TableCell>
                  <TableCell className="hidden text-text-secondary @md:table-cell">{day(s.createdAt)}</TableCell>
                  {/* A day, not a time: the session's record is renewed once a day. */}
                  <TableCell className="text-text-secondary">{day(s.updatedAt)}</TableCell>
                  <TableCell className="text-right">{s.id !== by.sessionId && <EndSessionButton id={s.id} device={device} />}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Panel>
    </>
  );
}
