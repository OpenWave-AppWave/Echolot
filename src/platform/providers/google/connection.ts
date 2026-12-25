import { createPrivateKey } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import type { AdminStep, Result } from "@/platform/auth/access";
import { db } from "@/platform/db/client";
import { accountEvent, appSetting, googleGrant, googleSource, siteSource, user } from "@/platform/db/schema";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { GoogleError } from "./errors";
import { callbackAddress, googleOrigin } from "./http";
import { exchangeCode, type OauthClient, type ServiceAccount, serviceToken } from "./tokens";

const ACCOUNT = "google_account";
const CLIENT = "google_oauth";
/** A secret opens only for the address it was checked at. */
const binding = (row: string) => ({ table: "app_setting", row, field: "secret", context: [googleOrigin()] });

/** How long the worker goes on looking for access after somebody asked for it. */
export const WATCH_MS = 3 * 24 * 60 * 60_000;

const KEY_FILE = z.object({ type: z.literal("service_account"), client_email: z.email().max(254), private_key: z.string().max(10_000) });

/** The JSON file of a service account; null when it is something else. Everything else in it, addresses too, is ignored. */
export function parseKeyFile(text: string): ServiceAccount | null {
  try {
    const file = KEY_FILE.parse(JSON.parse(text));
    if (createPrivateKey(file.private_key).asymmetricKeyType !== "rsa") return null;
    return { email: file.client_email, privateKey: file.private_key };
  } catch {
    return null;
  }
}

const serverAccount = () => process.env.GOOGLE_SERVICE_ACCOUNT || null;
const serverClient = (): OauthClient | null => (process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET ? { id: process.env.GOOGLE_OAUTH_CLIENT_ID, secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET } : null);

/** `name`: the address of the service account or the id of the client, neither of which is a secret. */
type Stored = { name: string; sealed: string };

async function stored(row: string) {
  const [found] = await db.select({ value: appSetting.value, at: appSetting.updatedAt, by: user.name }).from(appSetting).leftJoin(user, eq(user.id, appSetting.updatedById)).where(eq(appSetting.name, row));
  return found ? { ...(JSON.parse(found.value) as Stored), at: found.at, by: found.by } : null;
}

function open(row: string, sealed: string | undefined): string | null {
  if (!sealed) return null;
  try {
    return decryptSecret(sealed, binding(row));
  } catch {
    console.error(`the stored ${row} does not open with the current ENCRYPTION_KEYS`);
    return null;
  }
}

/** A key on the server wins. */
export async function serviceAccount(): Promise<ServiceAccount | null> {
  const server = serverAccount();
  if (server) return parseKeyFile(server);
  const row = await stored(ACCOUNT);
  const privateKey = open(ACCOUNT, row?.sealed);
  return privateKey ? { email: row!.name, privateKey } : null;
}

export async function oauthClient(): Promise<OauthClient | null> {
  const server = serverClient();
  if (server) return server;
  const row = await stored(CLIENT);
  const secret = open(CLIENT, row?.sealed);
  return secret ? { id: row!.name, secret } : null;
}

export type Way = {
  /** Where it comes from; null when there is none that can be read. One on the server that cannot be read still wins, without a name. */
  from: "server" | "settings" | null;
  /** The address or the client id; never the secret. */
  name: string | null;
  stored: { at: Date; by: string | null } | null;
};

/** What the screens show about one of the two ways. */
function way(row: Awaited<ReturnType<typeof stored>>, server: string | null | undefined, opened: boolean): Way {
  const saved = row && { at: row.at, by: row.by };
  if (server !== undefined) return { from: "server", name: server, stored: saved };
  return { from: opened ? "settings" : null, name: opened ? row!.name : null, stored: saved };
}

export async function googleConnection(): Promise<{ account: Way; client: Way }> {
  const [account, client] = await Promise.all([stored(ACCOUNT), stored(CLIENT)]);
  return {
    account: way(account, serverAccount() ? (parseKeyFile(serverAccount()!)?.email ?? null) : undefined, open(ACCOUNT, account?.sealed) !== null),
    client: way(client, serverClient()?.id, open(CLIENT, client?.sealed) !== null),
  };
}

export type GoogleCheck = { ok: true } | { ok: false; code: string };

/** Free: a token is asked for, nothing is read with it. */
export async function checkServiceAccount(account: ServiceAccount): Promise<GoogleCheck> {
  try {
    await serviceToken(account);
    return { ok: true };
  } catch (error) {
    if (error instanceof GoogleError) return { ok: false, code: error.code };
    throw error;
  }
}

/** Free: a code that was never given. A client that Google knows is told that the code is wrong, an unknown one that it is. */
export async function checkOauthClient(client: OauthClient): Promise<GoogleCheck> {
  try {
    await exchangeCode(client, "invented-to-check-the-client", "a".repeat(43), callbackAddress());
    return { ok: false, code: "not_understood" };
  } catch (error) {
    if (!(error instanceof GoogleError)) throw error;
    return error.code === "google_revoked" ? { ok: true } : { ok: false, code: error.code };
  }
}

async function save(step: AdminStep, row: string, name: string, secret: string, detail: string) {
  const values = { value: JSON.stringify({ name, sealed: encryptSecret(secret, binding(row)) } satisfies Stored), updatedById: step.id, updatedAt: new Date() };
  await step.tx.insert(appSetting).values({ name: row, ...values }).onConflictDoUpdate({ target: appSetting.name, set: values });
  await step.tx.insert(accountEvent).values({ type: "tool_saved", actorId: step.id, detail });
}

export async function saveServiceAccount(step: AdminStep, account: ServiceAccount) {
  await save(step, ACCOUNT, account.email, account.privateKey, "google");
  // What is read with the address is checked again with the new key.
  await step.tx.update(googleSource).set({ watchUntil: new Date(Date.now() + WATCH_MS) }).where(and(isNull(googleSource.grantId), isNotNull(googleSource.property)));
}

export const saveOauthClient = (step: AdminStep, client: OauthClient) => save(step, CLIENT, client.id, client.secret, "google_oauth");

async function remove(step: AdminStep, row: string, detail: string): Promise<Result> {
  const gone = await step.tx.delete(appSetting).where(eq(appSetting.name, row)).returning({ name: appSetting.name });
  if (!gone.length) return { ok: false, error: "not_found" };
  await step.tx.insert(accountEvent).values({ type: "tool_removed", actorId: step.id, detail });
  return { ok: true };
}

/** The sources of the removed way stop saying they work, and forget what that way saw. */
async function orphan(tx: AdminStep["tx"], signedIn: boolean) {
  const theirs = signedIn ? isNotNull(googleSource.grantId) : and(isNull(googleSource.grantId), isNotNull(googleSource.property));
  const rows = await tx.select({ siteId: googleSource.siteId, kind: googleSource.kind }).from(googleSource).where(theirs);
  for (const { siteId, kind } of rows)
    await tx.update(siteSource).set({ state: "needs_attention", lastErrorCode: "google_way_removed" }).where(and(eq(siteSource.siteId, siteId), eq(siteSource.kind, kind), inArray(siteSource.state, ["connected", "needs_attention"])));
  await tx.update(googleSource).set({ watchUntil: null }).where(theirs);
  const waiting = signedIn ? sql`${googleSource.facts} ? 'grant'` : sql`not (${googleSource.facts} ? 'grant')`;
  await tx.update(googleSource).set({ watchUntil: null, facts: sql`${googleSource.facts} - 'seen' - 'grant'` }).where(and(isNull(googleSource.property), waiting));
  if (signedIn) await tx.delete(googleGrant).where(notExists(tx.select().from(googleSource).where(eq(googleSource.grantId, googleGrant.id))));
}

export async function removeServiceAccount(step: AdminStep) {
  const result = await remove(step, ACCOUNT, "google");
  // A key on the server goes on working.
  if (result.ok && !serverAccount()) await orphan(step.tx, false);
  return result;
}
export async function removeOauthClient(step: AdminStep) {
  const result = await remove(step, CLIENT, "google_oauth");
  if (result.ok && !serverClient()) await orphan(step.tx, true);
  return result;
}
