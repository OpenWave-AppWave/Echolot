"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { adminChange, type Result } from "@/platform/auth/access";
import { requireAdmin, signedIn } from "@/platform/auth/session";
import { withoutQueryValues } from "@/platform/db/client";
import { HOSTNAME } from "@/platform/net/net-guard";
import { allow } from "@/platform/net/rate-limit";
import { queue } from "@/platform/runs/queue";
import { retryFailedJob } from "@/platform/runs/status";
import { clearSmtp, confirmSmtp, saveSmtp } from "../mail-server";
import { ownPassword } from "./input";

const PAGE = "/settings/instance";
// Header-safe one-line text: no control characters (CR/LF would split mail headers).
const line = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\p{Cc}]+$/u);
const smtpInput = z.object({
  host: z.string().trim().toLowerCase().max(253).regex(HOSTNAME),
  // The mail client refuses other ports than 465 and 587 (and private addresses) when it logs in.
  port: z.coerce.number().int().min(1).max(65535),
  username: line(254),
  password: z.string().max(500).regex(/^[^\p{Cc}]*$/u),
  fromEmail: z.email().max(254),
  fromName: line(100),
});
export type SmtpInput = { host: string; port: string; username: string; password: string; fromEmail: string; fromName: string };

/** Logs in to the mail server before saving it. */
export async function saveSmtpAction(input: SmtpInput, password: string) {
  const session = await requireAdmin();
  if (!allow(`mail-test:${session.user.id}`, 10, 15 * 60_000)) return { ok: false, error: "rate_limited" } as const;
  const parsed = smtpInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "smtp_invalid", field: String(parsed.error.issues[0]?.path[0] ?? "host") } as const;
  const result = await withoutQueryValues(saveSmtp(parsed.data, signedIn(session), ownPassword.parse(password)));
  revalidatePath(PAGE);
  return result;
}

/** Answers for a server whose admin lost access or the role, or changed their password: mail goes out through it again. */
export async function confirmSmtpAction(password: string, seen: string): Promise<Result> {
  const session = await requireAdmin();
  const shown = z.string().max(40).safeParse(seen);
  if (!shown.success) return { ok: false, error: "smtp_changed" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: ownPassword.parse(password) }, (step) => confirmSmtp(step, shown.data)));
  revalidatePath(PAGE);
  return result;
}

/** Waits on the network: the admins are told through the server that goes. */
export async function clearSmtpAction(password: string): Promise<Result> {
  const session = await requireAdmin();
  const result = await withoutQueryValues(clearSmtp(signedIn(session), ownPassword.parse(password)));
  revalidatePath(PAGE);
  return result;
}

const jobInput = z.object({ queue: z.string().min(1).max(200), id: z.uuid(), failedAt: z.iso.datetime({ precision: 6 }) });

export async function retryJobAction(job: { queue: string; id: string; failedAt: string }): Promise<Result> {
  const session = await requireAdmin();
  const parsed = jobInput.safeParse(job);
  if (!parsed.success) return { ok: false, error: "job_gone" };
  // Before the transaction: a queue that does not answer must not hold the access lock.
  const boss = await queue().catch(() => null);
  if (!boss) return { ok: false, error: "queue_unavailable" };
  const result = await withoutQueryValues(adminChange(signedIn(session), { password: null }, (step) => retryFailedJob(step, boss, parsed.data)));
  revalidatePath(PAGE);
  return result;
}
