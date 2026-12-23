import { eq } from "drizzle-orm";
import { db } from "@/platform/db/client";
import { appSetting } from "@/platform/db/schema";
import { noteProviderError } from "@/platform/providers/errors";
import { decryptSecret, encryptSecret, type SecretBinding } from "@/platform/secrets/secrets";
import { type ConnectionError, createSmtpTransport, mapConnectionError, withDeadline } from "./connection";
import { type SystemMailContent, systemMailHtml } from "./html";
import { MAIL_LOGO_CID, MAIL_LOGO_PNG } from "./logo";

/**
 * The SMTP server Echolot sends its own mail through (password reset links, invites), set in the settings. Stored as one
 * `app_setting` row (JSON); the password inside is sealed for its server and never leaves the mail client.
 */
export type SmtpSettings = { host: string; port: number; username: string; fromEmail: string; fromName: string };
/** `trusted`: an active admin answers for it (`updated_by_id`). Without it nothing is sent. */
export type StoredServer = SmtpSettings & { password: string; trusted: boolean };

export const SYSTEM_SMTP = "system_smtp";
const binding = ({ host, port, username }: Pick<SmtpSettings, "host" | "port" | "username">): SecretBinding => ({ table: "app_setting", row: SYSTEM_SMTP, field: "password", context: [host, port, username] });

export const sealServer = ({ host, port, username, fromEmail, fromName }: SmtpSettings, password: string): StoredServer => ({ host, port, username, fromEmail, fromName, password: encryptSecret(password, binding({ host, port, username })), trusted: true });
export const openPassword = (server: StoredServer) => decryptSecret(server.password, binding(server));

export async function loadServer(): Promise<StoredServer | null> {
  const [row] = await db.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.name, SYSTEM_SMTP));
  return row ? (JSON.parse(row.value) as StoredServer) : null;
}

/** Whether mail goes out: a server nobody answers for counts as none. */
export const smtpConfigured = async () => (await loadServer())?.trusted === true;

export type Message = { to: string; subject: string; text: string; html?: SystemMailContent };

/**
 * Sends one message through the system SMTP server: plain text plus, when `html` is given, a branded HTML part with
 * the logo inline. Returns an error code instead of throwing; "unconfirmed": nobody answers for the server.
 */
export async function sendSystemMail(message: Message): Promise<"not_configured" | "unconfirmed" | ConnectionError | null> {
  const server = await loadServer();
  if (!server) return "not_configured";
  if (!server.trusted) return "unconfirmed";
  const [failure] = await sendThrough(server, [message]);
  if (failure) await noteProviderError("mail", failure);
  return failure;
}

/** For one batch, however slowly its server answers: the library's own limits only cover silence. */
const SEND_MS = 60_000;

/** Sends through this very server, also when it is no longer the system's: the notice that it was replaced. */
export async function sendThrough(server: StoredServer, messages: Message[]): Promise<(ConnectionError | null)[]> {
  let transport: Awaited<ReturnType<typeof createSmtpTransport>>;
  try {
    transport = await createSmtpTransport({ host: server.host, port: server.port }, { username: server.username, password: openPassword(server) }, { pooled: messages.length > 1 });
  } catch (error) {
    return messages.map(() => mapConnectionError(error));
  }
  const done: (ConnectionError | null)[] = messages.map(() => "timeout");
  try {
    // shortcut: a send cut off here leaves its socket to the library's own time limits; own the sockets if one ever stays.
    const sending = Promise.all(
      messages.map(async ({ html, ...plain }, i) => {
        try {
          await transport.sendMail({
            from: { name: server.fromName, address: server.fromEmail },
            ...plain,
            ...(html && {
              html: systemMailHtml(html),
              attachments: [{ filename: "echolot.png", content: MAIL_LOGO_PNG, cid: MAIL_LOGO_CID, contentType: "image/png", contentDisposition: "inline" as const }],
            }),
          });
          done[i] = null;
        } catch (error) {
          done[i] = mapConnectionError(error);
        }
      }),
    );
    await withDeadline(sending, SEND_MS + messages.length * 2000, () => transport.close());
    return done;
  } catch {
    return [...done];
  } finally {
    transport.close();
  }
}
