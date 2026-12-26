import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AdminStep, Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, user } from "@/platform/db/schema";
import { forgetTrouble, type Trouble, troubleOf } from "@/platform/providers/errors";
import { TransportError } from "@/platform/providers/http";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { getKey, modelOrigin } from "./http";
import type { Model } from "./request";

export const PROVIDER = "openrouter";
/** The key opens only for the address it was checked at. */
const binding = () => ({ table: "app_setting", row: PROVIDER, field: "key", context: [modelOrigin()] });

/** `writing` null: the same as `reading`, until somebody changes it. */
type Models = { reading: Model | null; writing: Model | null };
type Stored = Models & { sealed: string | null };

const serverKey = () => process.env.OPENROUTER_API_KEY || null;

function open(sealed: string | null): string | null {
  if (!sealed) return null;
  try {
    return decryptSecret(sealed, binding());
  } catch {
    console.error("the stored OpenRouter key does not open with the current ENCRYPTION_KEYS");
    return null;
  }
}

async function stored() {
  const [row] = await db.select({ value: appSetting.value, at: appSetting.updatedAt, by: user.name }).from(appSetting).leftJoin(user, eq(user.id, appSetting.updatedById)).where(eq(appSetting.name, PROVIDER));
  return row ? { ...(JSON.parse(row.value) as Stored), at: row.at, by: row.by } : null;
}

/** Read for every question, so that a new key or model works at once. A key set on the server wins. */
export async function current(): Promise<{ key: string | null } & Models> {
  const row = await stored();
  return { key: serverKey() ?? open(row?.sealed ?? null), reading: row?.reading ?? null, writing: row?.writing ?? null };
}

export type Connection = Trouble & Models & {
  /** Where the key comes from; null when there is none that opens. */
  from: "server" | "settings" | null;
  /** Something was saved in the settings; `key` false when only the models were. */
  stored: { at: Date; by: string | null; key: boolean } | null;
};

/** What the settings show. Never the key. */
export async function connection(): Promise<Connection> {
  const [row, trouble] = await Promise.all([stored(), troubleOf(PROVIDER)]);
  const from = serverKey() ? "server" : open(row?.sealed ?? null) ? "settings" : null;
  return { from, stored: row && { at: row.at, by: row.by, key: row.sealed !== null }, reading: row?.reading ?? null, writing: row?.writing ?? null, ...trouble };
}

/** `left`: what the key may still spend, in US dollars; null when it has no limit. It is not the balance of the account. */
export type KeyCheck = { ok: true; left: number | null } | { ok: false; code: string };
const KEY = z.object({ data: z.object({ limit_remaining: z.number().nullable() }) });

/** The free call that says whether the key works. */
export async function checkKey(key: string, timeoutMs: number): Promise<KeyCheck> {
  let received;
  try {
    received = await getKey(key, timeoutMs);
  } catch (error) {
    if (error instanceof TransportError) return { ok: false, code: error.code === "not_sent" ? "not_sent" : "no_answer" };
    throw error;
  }
  if (received.httpStatus === 401 || received.httpStatus === 403) return { ok: false, code: "key_refused" };
  if (received.httpStatus === 429) return { ok: false, code: "too_many" };
  if (received.httpStatus >= 500) return { ok: false, code: "provider_error" };
  const read = KEY.safeParse(received.json).data;
  if (received.httpStatus !== 200 || !read) return { ok: false, code: "not_understood" };
  return { ok: true, left: read.data.limit_remaining };
}

/** Stores what was just checked. What is left out stays as it is stored at that moment. Work that stood still goes on. */
export async function saveConnection(step: AdminStep, { key, ...models }: Partial<Models> & { key?: string }) {
  const [row] = await step.tx.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.name, PROVIDER)).for("update");
  const before = row ? (JSON.parse(row.value) as Stored) : null;
  const next: Stored = { reading: null, writing: null, ...before, ...models, sealed: key ? encryptSecret(key, binding()) : (before?.sealed ?? null) };
  const values = { value: JSON.stringify(next), updatedById: step.id, updatedAt: new Date() };
  await step.tx.insert(appSetting).values({ name: PROVIDER, ...values }).onConflictDoUpdate({ target: appSetting.name, set: values });
  await step.tx.insert(accountEvent).values({ type: "tool_saved", actorId: step.id, detail: PROVIDER });
  await forgetTrouble(step, PROVIDER);
}

/** The models stay: they are no secret, and the next key will want them. */
export async function removeKey(step: AdminStep): Promise<Result> {
  const [row] = await step.tx.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.name, PROVIDER)).for("update");
  const before = row ? (JSON.parse(row.value) as Stored) : null;
  if (!before?.sealed) return { ok: false, error: "not_found" };
  await step.tx.update(appSetting).set({ value: JSON.stringify({ ...before, sealed: null }), updatedById: step.id, updatedAt: new Date() }).where(eq(appSetting.name, PROVIDER));
  await step.tx.insert(accountEvent).values({ type: "tool_removed", actorId: step.id, detail: PROVIDER });
  return { ok: true };
}
