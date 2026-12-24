import { getFormatter, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Facts } from "@/components/facts";
import { Panel } from "@/components/panel";
import { StatusLine } from "@/components/status-line";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withoutQueryValues } from "@/platform/db/client";
import { providerErrors } from "@/platform/providers/errors";
import { reasonText } from "@/platform/providers/reasons";
import { lastWorkerReport, queueFigures } from "@/platform/runs/status";
import { smtpStatus } from "../mail-server";
import { RetryButton } from "./row-button";
import { SmtpConfirm, SmtpForm } from "./smtp-form";

export async function InstanceSettings() {
  const [t, format, worker, queue, errors, mail] = await Promise.all([
    getTranslations(),
    getFormatter(),
    withoutQueryValues(lastWorkerReport()),
    withoutQueryValues(queueFigures()),
    withoutQueryValues(providerErrors()),
    withoutQueryValues(smtpStatus()),
  ]);
  const when = (date: Date) => format.dateTime(date, { dateStyle: "medium", timeStyle: "medium" });
  const b = (chunks: ReactNode) => <b>{chunks}</b>;
  const state = !worker ? t("instance.never") : t.rich(worker.silent ? "instance.silent" : "instance.running", { when: when(worker.reportedAt), b });
  const figure = (n: number | undefined) => (n === undefined ? t("instance.noData") : format.number(n));
  // A code the app gives has words; a kind of error from a job is shown as it is.
  const reason = (code: string) => (t.has(`connection.${code}`) ? t(`connection.${code}`) : t.has(`runs.reasons.${code}`) || code.startsWith("status_") ? reasonText(t, code) : code);
  return (
    <>
      <Panel title={t("instance.title")}>
        <div className="grid gap-5 pl-4">
          <StatusLine tone={!worker || worker.silent ? "error" : "ok"} items={[state]} />
          <Facts
            items={[
              { key: "since", label: t("instance.startedAt"), value: worker && !worker.silent ? when(worker.startedAt) : t("instance.noData") },
              { key: "waiting", label: t("instance.waiting"), value: figure(queue?.waiting) },
              { key: "active", label: t("instance.active"), value: figure(queue?.running) },
              { key: "failed", label: t("instance.failedCount"), value: figure(queue?.failed) },
            ]}
          />
          {queue && <p className="text-xs text-muted-foreground">{t("instance.asOf", { when: when(new Date()) })}</p>}
        </div>
      </Panel>

      <Panel title={t("instance.failed.title")} description={queue && queue.failed > queue.recent.length ? t("instance.failed.recent", { shown: queue.recent.length, count: queue.failed }) : undefined}>
        {!queue?.recent.length ? (
          <p className="text-sm text-muted-foreground">{queue ? t("instance.failed.empty") : t("instance.noData")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("instance.failed.job")}</TableHead>
                <TableHead>{t("instance.failed.when")}</TableHead>
                <TableHead>{t("instance.failed.code")}</TableHead>
                <TableHead className="w-12">
                  <span className="sr-only">{t("instance.failed.actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queue.recent.map((job) => (
                <TableRow key={job.id}>
                  <TableCell className="font-mono text-xs">{job.queue}</TableCell>
                  <TableCell className="text-text-secondary">{when(new Date(job.failedAt))}</TableCell>
                  <TableCell className="text-text-secondary">{job.code === "unknown" ? t("instance.unknownError") : job.code}</TableCell>
                  <TableCell>
                    <RetryButton job={{ queue: job.queue, id: job.id, failedAt: job.failedAt }} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <Panel title={t("instance.providers.title")}>
        {errors.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("instance.providers.empty")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("instance.providers.name")}</TableHead>
                <TableHead>{t("instance.failed.code")}</TableHead>
                <TableHead>{t("instance.failed.when")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {errors.map((error) => (
                <TableRow key={error.provider}>
                  <TableCell className="font-medium">{t.has(`instance.providers.${error.provider}`) ? t(`instance.providers.${error.provider}`) : error.provider}</TableCell>
                  <TableCell className="text-text-secondary">{reason(error.code)}</TableCell>
                  <TableCell className="text-text-secondary">{when(error.at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      <Panel
        aria-label={t("mailServer.title")}
        title={t("mailServer.title")}
        description={t("mailServer.intro")}
        action={mail && <Badge variant={mail.trusted ? "success" : "warning"}>{t(mail.trusted ? "mailServer.on" : "mailServer.waits")}</Badge>}
      >
        <div className="grid gap-5">
          {!mail && <p className="text-sm text-text-secondary">{t("mailServer.off")}</p>}
          {mail?.trusted && mail.updatedBy && <p className="text-sm text-text-secondary">{t("mailServer.savedBy", { name: mail.updatedBy, date: when(mail.updatedAt) })}</p>}
          {mail && !mail.trusted && <SmtpConfirm host={mail.host} seen={mail.updatedAt.toISOString()} />}
          <SmtpForm saved={mail && { host: mail.host, port: mail.port, username: mail.username, fromEmail: mail.fromEmail, fromName: mail.fromName }} />
        </div>
      </Panel>
    </>
  );
}
