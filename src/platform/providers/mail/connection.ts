import { isIP } from "node:net";
import nodemailer from "nodemailer";
import SMTPConnection from "nodemailer/lib/smtp-connection";
import { GuardError, resolvePublicHost } from "@/platform/net/net-guard";

export type MailServer = { host: string; port: number };
export type Credentials = { username: string; password: string };

export type ConnectionError =
  | "wrong_password"
  | "host_not_found"
  | "connection_refused"
  | "tls_error"
  | "timeout"
  | "address_not_allowed"
  | "port_not_allowed"
  | "connection_failed";

class PortError extends Error {}

const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 20_000 };
const DEADLINE_MS = 20_000;
// EHLO name; the default would reveal the container hostname.
const EHLO_NAME = "echolot";

/** Library timeouts only cover silence; a server that trickles bytes is cut off here, whatever stage it is in. */
export function withDeadline<T>(work: Promise<T>, ms: number, abort: () => void): Promise<T> {
  const { promise: expired, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    // Reject first: abort() can synchronously fail `work` with a less precise error.
    reject(Object.assign(new Error("deadline exceeded"), { code: "ETIMEDOUT" }));
    abort();
  }, ms);
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

/** Maps library errors to user-facing codes. Never log the raw error: it may echo server responses. */
export function mapConnectionError(error: unknown): ConnectionError {
  if (error instanceof GuardError) return error.code;
  if (error instanceof PortError) return "port_not_allowed";
  const e = (error ?? {}) as { code?: string; originalCode?: string; authenticationFailed?: boolean; cause?: { code?: string } };
  if (e.authenticationFailed || e.code === "EAUTH") return "wrong_password";
  const code = e.originalCode ?? e.cause?.code ?? e.code ?? "";
  if (["ENOTFOUND", "EDNS", "EAI_AGAIN"].includes(code)) return "host_not_found";
  if (code === "ECONNREFUSED") return "connection_refused";
  if (/TIMEOUT|TIMEDOUT/i.test(code)) return "timeout";
  if (code === "ETLS" || /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|HOSTNAME|ERR_TLS/i.test(code)) return "tls_error";
  return "connection_failed";
}

/** 465 is TLS from the first byte, 587 upgrades with STARTTLS; no other port is a submission port. */
const PORTS = [465, 587];

/** Test hook (local compose only, `start.ts` refuses it elsewhere): exact host names that may be private, use any port and self-signed TLS. */
const isInsecureTestHost = (host: string) => (process.env.INSECURE_MAIL_TEST_HOSTS ?? "").split(",").some((h) => h.trim() !== "" && h.trim().toLowerCase() === host.toLowerCase());

async function connectionTarget(server: MailServer) {
  const testHost = isInsecureTestHost(server.host);
  if (!testHost && !PORTS.includes(server.port)) throw new PortError();
  const address = testHost ? server.host : await resolvePublicHost(server.host);
  return {
    address,
    implicitTls: server.port !== 587,
    // Certificates are checked against the name the member entered, while the socket goes to the vetted address.
    servername: isIP(server.host) ? undefined : server.host,
    rejectUnauthorized: !testHost,
  };
}

/** Logs in to an SMTP server and out again; null when it worked. */
export async function testSmtp(server: MailServer, credentials: Credentials): Promise<ConnectionError | null> {
  try {
    const target = await connectionTarget(server);
    // A bare connection (not a transport) so the deadline can destroy the socket in any SMTP stage.
    const connection = new SMTPConnection({
      host: target.address,
      port: server.port,
      secure: target.implicitTls,
      requireTLS: !target.implicitTls,
      tls: { servername: target.servername, rejectUnauthorized: target.rejectUnauthorized, minVersion: "TLSv1.2" },
      ...TIMEOUTS,
      name: EHLO_NAME,
      logger: false,
      debug: false,
    });
    connection.on("error", () => {});
    const { promise: session, resolve, reject } = Promise.withResolvers<void>();
    connection.once("error", reject);
    connection.once("end", () => reject(Object.assign(new Error("connection closed"), { code: "ECONNECTION" })));
    connection.connect((connectError) => {
      if (connectError) return reject(connectError);
      connection.login({ user: credentials.username, pass: credentials.password }, (loginError) => (loginError ? reject(loginError) : resolve()));
    });
    try {
      await withDeadline(session, DEADLINE_MS, () => connection.close());
    } finally {
      connection.close();
    }
    return null;
  } catch (error) {
    return mapConnectionError(error);
  }
}

/** A one-off SMTP transport through the guard. */
export async function createSmtpTransport(server: MailServer, credentials: Credentials, { pooled = false } = {}) {
  const target = await connectionTarget(server);
  return nodemailer.createTransport({
    // Many messages at once (an email to every member): a few reused connections instead of one per message.
    ...(pooled && { pool: true, maxConnections: 3, maxMessages: 100 }),
    host: target.address,
    port: server.port,
    secure: target.implicitTls,
    requireTLS: !target.implicitTls,
    tls: { servername: target.servername, rejectUnauthorized: target.rejectUnauthorized, minVersion: "TLSv1.2" },
    auth: { user: credentials.username, pass: credentials.password },
    ...TIMEOUTS,
    name: EHLO_NAME,
    logger: false,
    debug: false,
  });
}
