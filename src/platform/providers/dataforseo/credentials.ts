import { eq } from "drizzle-orm";
import { db, type Tx } from "@/platform/db/client";
import { appSetting } from "@/platform/db/schema";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { type Login, providerOrigin } from "./http";

export const SETTING = "dataforseo";
/** Login and password are sealed together and open only for the address they were checked at. */
const binding = () => ({ table: "app_setting", row: SETTING, field: "login", context: [providerOrigin()] });

export const sealLogin = ({ login, password }: Login) => JSON.stringify({ sealed: encryptSecret(JSON.stringify({ login, password }), binding()) });

/** Set on the server, they win over stored ones. */
export function serverLogin(env = process.env): Login | null {
  return env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD ? { login: env.DATAFORSEO_LOGIN, password: env.DATAFORSEO_PASSWORD } : null;
}

/** Read for every request, so that replaced credentials work at once. Null when there are none that open. */
export async function currentLogin(from: Tx | typeof db = db): Promise<Login | null> {
  const onServer = serverLogin();
  if (onServer) return onServer;
  const [row] = await from.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.name, SETTING));
  if (!row) return null;
  try {
    return JSON.parse(decryptSecret((JSON.parse(row.value) as { sealed: string }).sealed, binding())) as Login;
  } catch {
    console.error("the stored DataForSEO login does not open with the current ENCRYPTION_KEYS");
    return null;
  }
}
