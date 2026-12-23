import { and, eq, isNull } from "drizzle-orm";
import { createFormatter, createTranslator } from "next-intl";
import { isLocale } from "@/lib/locale";
import { adminChange, type AdminStep, type Result, type SignedIn } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, user } from "@/platform/db/schema";
import { type ConnectionError, testSmtp } from "@/platform/providers/mail/connection";
import { loadServer, openPassword, sealServer, sendThrough, type SmtpSettings, type StoredServer, SYSTEM_SMTP } from "@/platform/providers/mail/system-mail";
import en from "../../../messages/en.json";
import pl from "../../../messages/pl.json";
import { mailName } from "./members";
import { endMailedLinks } from "./offers";

/** What the settings show: the server without its password, and who answers for it. */
export async function smtpStatus() {
  const [row] = await db
    .select({ value: appSetting.value, updatedAt: appSetting.updatedAt, updatedById: appSetting.updatedById, updatedBy: user.name })
    .from(appSetting)
    .leftJoin(user, eq(user.id, appSetting.updatedById))
    .where(eq(appSetting.name, SYSTEM_SMTP));
  if (!row) return null;
  const { host, port, username, fromEmail, fromName, trusted } = JSON.parse(row.value) as StoredServer;
  return { host, port, username, fromEmail, fromName, trusted: trusted === true, updatedAt: row.updatedAt, updatedById: row.updatedById, updatedBy: row.updatedBy };
}

const sameMailbox = (a: SmtpSettings, b: SmtpSettings) => a.host === b.host && a.port === b.port && a.username === b.username;

async function lockServer({ tx }: AdminStep) {
  const [row] = await tx.select({ value: appSetting.value, updatedAt: appSetting.updatedAt }).from(appSetting).where(eq(appSetting.name, SYSTEM_SMTP)).for("update");
  return row ? { server: JSON.parse(row.value) as StoredServer, updatedAt: row.updatedAt } : null;
}

/**
 * Logs in to the server before saving, with the admin's own password: every reset link will go through it. An empty
 * server password keeps the stored one, but only for the same host, port and login: it is only ever sent to the server it
 * was saved for. The admins hear of another server through the one they had.
 */
export async function saveSmtp(input: SmtpSettings & { password: string }, by: SignedIn, ownPassword: string, tester = testSmtp): Promise<Result | { ok: false; error: "connection"; detail: ConnectionError }> {
  const previous = await loadServer();
  let password = input.password;
  if (!password) {
    if (!previous || !sameMailbox(previous, input)) return { ok: false, error: "smtp_password_required" };
    password = openPassword(previous);
  }
  const failure = await tester({ host: input.host, port: input.port }, { username: input.username, password });
  if (failure) return { ok: false, error: "connection", detail: failure };
  // Asked after the server's answer: its details mistyped a few times must not use up the tries of the own password.
  const saved = await adminChange<{ before: StoredServer | null }>(by, { password: ownPassword }, async (step) => {
    const before = (await lockServer(step))?.server ?? null;
    // The stored password was removed or replaced while the server answered: it must not come back.
    if (!input.password && before?.password !== previous?.password) return { ok: false, error: "smtp_changed" };
    if (before && !sameMailbox(before, input)) await endMailedLinks(step.tx, step.id);
    const row = { value: JSON.stringify(sealServer(input, password)), updatedById: step.id, updatedAt: new Date() };
    await step.tx.insert(appSetting).values({ name: SYSTEM_SMTP, ...row }).onConflictDoUpdate({ target: appSetting.name, set: row });
    await step.tx.insert(accountEvent).values({ type: "smtp_saved", actorId: step.id, detail: `${input.host}:${input.port} · ${input.fromEmail}` });
    return { ok: true, before };
  });
  if (!saved.ok) return saved;
  const { before } = saved;
  if (before && (!sameMailbox(before, input) || before.fromEmail !== input.fromEmail)) await tellAdmins(before, by.id, input.host);
  return { ok: true };
}

/** An admin answers for the server as they see it (`seen`: when it was saved); mail goes out again. */
export async function confirmSmtp(step: AdminStep, seen: string): Promise<Result> {
  const found = await lockServer(step);
  if (found?.updatedAt.toISOString() !== seen) return { ok: false, error: "smtp_changed" };
  const { server } = found;
  await step.tx.update(appSetting).set({ value: JSON.stringify({ ...server, trusted: true } satisfies StoredServer), updatedById: step.id, updatedAt: new Date() }).where(eq(appSetting.name, SYSTEM_SMTP));
  await step.tx.insert(accountEvent).values({ type: "smtp_confirmed", actorId: step.id, detail: `${server.host}:${server.port} · ${server.fromEmail}` });
  return { ok: true };
}

export async function clearSmtp(by: SignedIn, ownPassword: string): Promise<Result> {
  const removed = await adminChange<{ server: StoredServer }>(by, { password: ownPassword }, async (step) => {
    const found = await lockServer(step);
    if (!found) return { ok: false, error: "not_found" };
    await step.tx.delete(appSetting).where(eq(appSetting.name, SYSTEM_SMTP));
    await endMailedLinks(step.tx, step.id);
    await step.tx.insert(accountEvent).values({ type: "smtp_removed", actorId: step.id, detail: `${found.server.host}:${found.server.port}` });
    return { ok: true, server: found.server };
  });
  if (!removed.ok) return removed;
  await tellAdmins(removed.server, by.id, null);
  return { ok: true };
}

/**
 * Tells every active admin, through the server the instance had until now, that mail goes another way (`host`) or nowhere
 * (null): the one place whoever changed it does not hold. Best effort. Also through a server that waits for confirmation:
 * whoever changes it could have put it in that state a moment earlier, and the notice carries no link that lets anybody in.
 */
async function tellAdmins(before: StoredServer, actorId: string, host: string | null) {
  const admins = await db
    .select({ id: user.id, name: user.name, email: user.email, locale: user.locale })
    .from(user)
    .where(and(isNull(user.deactivatedAt), eq(user.role, "admin")));
  const who = mailName(admins.find((a) => a.id === actorId)?.name ?? "—");
  const url = new URL("/settings/instance", process.env.BETTER_AUTH_URL).toString();
  const results = await sendThrough(
    before,
    admins.map((admin) => {
      const locale = isLocale(admin.locale) ? admin.locale : "en";
      const t = createTranslator({ locale, messages: locale === "pl" ? pl : en, namespace: "mailServer.notice" });
      const when = createFormatter({ locale, timeZone: "Europe/Warsaw" }).dateTime(new Date(), { dateStyle: "medium", timeStyle: "short" });
      const what = host ? t("changed", { name: who, when, host }) : t("removed", { name: who, when });
      return { to: admin.email, subject: t("subject"), text: `${what}\n\n${t("check")}\n${url}`, html: { preheader: what, heading: t("subject"), paragraphs: [what, t("check")], button: { label: t("button"), url }, footer: t("footer") } };
    }),
  );
  const failed = results.filter(Boolean);
  if (failed.length) console.error(`mail server notice: ${failed.length} of ${results.length} not sent (${failed[0]})`);
}
