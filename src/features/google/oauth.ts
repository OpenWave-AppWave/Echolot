import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { callbackAddress, consentUrl, exchangeCode, GoogleError, oauthClient, SCOPES } from "@/platform/providers/google";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { signedInAccount } from "./access";

// The button way: state and PKCE, kept in a sealed cookie that opens for the session that started it, for ten minutes.

export const CONSENT_COOKIE = "echolot_google";
export const CONSENT_SECONDS = 600;

const binding = (sessionId: string) => ({ table: "cookie", row: sessionId, field: CONSENT_COOKIE });
const KEPT = z.object({ state: z.string(), verifier: z.string(), until: z.number() });
const random = () => randomBytes(32).toString("base64url");

/** Null: the instance has no OAuth client. */
export async function startConsent(siteId: string, sessionId: string) {
  const client = await oauthClient();
  if (!client) return null;
  const [state, verifier] = [`${siteId}.${random()}`, random()];
  const url = consentUrl({
    client_id: client.id,
    redirect_uri: callbackAddress(),
    response_type: "code",
    scope: `openid email ${SCOPES.gsc} ${SCOPES.ga4}`,
    access_type: "offline",
    prompt: "consent select_account",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  });
  return { url, cookie: encryptSecret(JSON.stringify({ state, verifier, until: Date.now() + CONSENT_SECONDS * 1000 }), binding(sessionId)) };
}

export type ConsentEnd = { siteId: string | null; result: "signed_in" | "denied" | "failed" };

/** `siteId` is only where to send the person: nothing is done for it unless the cookie says the same. */
export async function finishConsent(cookie: string | undefined, query: URLSearchParams, sessionId: string, now = Date.now()): Promise<ConsentEnd> {
  const state = query.get("state") ?? "";
  const siteId = z.uuid().safeParse(state.split(".")[0]).data ?? null;
  const failed = { siteId, result: "failed" } as const;
  let kept: z.infer<typeof KEPT>;
  try {
    kept = KEPT.parse(JSON.parse(decryptSecret(cookie ?? "", binding(sessionId))));
  } catch {
    return failed;
  }
  if (!siteId || kept.state !== state || kept.until < now) return failed;
  if (query.get("error")) return { siteId, result: "denied" };
  const client = await oauthClient();
  const code = query.get("code");
  if (!client || !code) return failed;
  try {
    await signedInAccount(siteId, await exchangeCode(client, code, kept.verifier, callbackAddress()));
  } catch (error) {
    if (error instanceof GoogleError) return failed;
    throw error;
  }
  return { siteId, result: "signed_in" };
}
