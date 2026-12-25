import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { callbackAddress, consentUrl, exchangeCode, GoogleError, oauthClient, SCOPES } from "@/platform/providers/google";
import { decryptSecret, encryptSecret } from "@/platform/secrets/secrets";
import { signedInAccount } from "./access";
import { findLink, finishLink } from "@/platform/auth/connect-link";

// The button way: state and PKCE, kept in a sealed cookie for ten minutes. A member's opens for the session that started
// it. Whoever came with a connect link has no session: their cookie holds the link's token, which is asked about again.

export const CONSENT_COOKIE = "echolot_google";
export const LINK_CONSENT_COOKIE = "echolot_google_link";
export const CONSENT_SECONDS = 600;
/** The cookie of a link outlives the consent, so that somebody who took too long still comes back to their page. */
export const LINK_CONSENT_SECONDS = 86_400;

/** What the state of a link starts with, where a member's has the site. */
const LINK = "link";
const ofSession = (sessionId: string) => ({ table: "cookie", row: sessionId, field: CONSENT_COOKIE });
const ofLink = { table: "cookie", row: LINK, field: LINK_CONSENT_COOKIE };
type Binding = ReturnType<typeof ofSession>;
const KEPT = z.object({ state: z.string(), verifier: z.string(), until: z.number(), token: z.string().optional() });
type Kept = z.infer<typeof KEPT>;
const random = () => randomBytes(32).toString("base64url");

/** Null: the instance has no OAuth client. */
async function start(from: string, binding: Binding, token?: string) {
  const client = await oauthClient();
  if (!client) return null;
  const [state, verifier] = [`${from}.${random()}`, random()];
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
  return { url, cookie: encryptSecret(JSON.stringify({ state, verifier, until: Date.now() + CONSENT_SECONDS * 1000, token } satisfies Kept), binding) };
}
export const startConsent = (siteId: string, sessionId: string) => start(siteId, ofSession(sessionId));
export const startLinkConsent = (token: string) => start(LINK, ofLink, token);

function opened(cookie: string | undefined, binding: Binding): Kept | null {
  try {
    return KEPT.parse(JSON.parse(decryptSecret(cookie ?? "", binding)));
  } catch {
    return null;
  }
}

type End = "signed_in" | "denied" | "failed";
/** `take`: what is done with the account once everything about the return is right. */
async function finish(kept: Kept, query: URLSearchParams, now: number, take: (account: Awaited<ReturnType<typeof exchangeCode>>) => Promise<void>): Promise<End> {
  if (kept.state !== query.get("state") || kept.until < now) return "failed";
  if (query.get("error")) return "denied";
  const client = await oauthClient();
  const code = query.get("code");
  if (!client || !code) return "failed";
  try {
    await take(await exchangeCode(client, code, kept.verifier, callbackAddress()));
  } catch (error) {
    if (error instanceof GoogleError) return "failed";
    throw error;
  }
  return "signed_in";
}

export type ConsentEnd = { siteId: string | null; result: End };

/** `siteId` is only where to send the person: nothing is done for it unless the cookie says the same. */
export async function finishConsent(cookie: string | undefined, query: URLSearchParams, sessionId: string, now = Date.now()): Promise<ConsentEnd> {
  const siteId = z.uuid().safeParse(query.get("state")?.split(".")[0]).data ?? null;
  const kept = opened(cookie, ofSession(sessionId));
  if (!siteId || !kept) return { siteId, result: "failed" };
  return { siteId, result: await finish(kept, query, now, (account) => signedInAccount(siteId, account)) };
}

export const isLinkReturn = (query: URLSearchParams) => !!query.get("state")?.startsWith(`${LINK}.`);

/** `token`: where to send the person, from the cookie; null when it is gone. A link that ended meanwhile does nothing. */
export async function finishLinkConsent(cookie: string | undefined, query: URLSearchParams, now = Date.now()): Promise<{ token: string | null; result: End }> {
  const kept = opened(cookie, ofLink);
  if (!kept?.token) return { token: null, result: "failed" };
  const link = await findLink(kept.token);
  if (link.state !== "open") return { token: kept.token, result: "failed" };
  const result = await finish(kept, query, now, async (account) => {
    await signedInAccount(link.siteId, account, link.id);
    await finishLink(link);
  });
  return { token: kept.token, result };
}
